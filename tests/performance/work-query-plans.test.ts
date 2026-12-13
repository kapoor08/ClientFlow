import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
vi.mock("@/server/db/client", async () => ({
  db: (await import("../integration/transaction-harness")).db,
}));
const principal = vi.hoisted(() => ({ organizationId: "perf-large", roleKey: "owner" }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => principal,
}));
import {
  setup,
  cleanup,
  raw,
  table,
  schema,
  captureQueries,
  explainScopedQuery,
  applyWorkQueryIndexMigration,
} from "../integration/transaction-harness";
import { listClientsForUser } from "@/server/clients";
import { listProjectsForUser } from "@/server/projects";
import { listTasksForUser } from "@/server/tasks";
import { listAllFilesForUser } from "@/server/files";

if (process.env.CLIENTFLOW_PERFORMANCE_TESTS !== "1")
  throw new Error("Set CLIENTFLOW_PERFORMANCE_TESTS=1 for the disposable large-data benchmark.");
const workTables = [
  "clients",
  "projects",
  "tasks",
  "project_files",
  "task_comments",
  "task_attachments",
  "task_assignees",
];
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
const rows = async (query: string, params: unknown[] = []) =>
  (await raw(query, params)) as Record<string, unknown>[];
async function seed() {
  // Preserve all existing production indexes, excluding this task's candidate indexes.
  const indexes = await rows(
    `select indexname,indexdef from pg_indexes where schemaname='public' and tablename=any($1::text[])`,
    [workTables],
  );
  const present = new Set(
    (await rows(`select indexname from pg_indexes where schemaname=$1`, [schema])).map(
      (row) => row.indexname,
    ),
  );
  for (const index of indexes) {
    if (String(index.indexname).startsWith("cf054_") || present.has(index.indexname)) continue;
    const statement = String(index.indexdef).replaceAll(" ON public.", ` ON ${quote(schema)}.`);
    if (/\bpublic\./.test(statement)) throw new Error("Unsafe benchmark index scope.");
    await raw(statement);
  }
  // Bulk fixtures skip independent usage/outbox/upload triggers. Internal FK triggers are not disabled.
  for (const name of workTables) await raw(`alter table ${table(name)} disable trigger user`);
  await raw(
    `insert into ${table("organizations")} (id,name,slug) values ('perf-large','Large','perf-large'),('perf-foreign','Foreign','perf-foreign'),('perf-small','Small','perf-small')`,
  );
  await raw(
    `insert into ${table("user")} (id,name,email,email_verified,created_at,updated_at) values ('perf-user','Fixture','fixture@performance.invalid',true,now(),now())`,
  );
  for (const [org, clients, projects, tasks, files] of [
    ["perf-large", 5000, 10000, 50000, 5000],
    ["perf-foreign", 5000, 10000, 50000, 5000],
    ["perf-small", 40, 80, 400, 40],
  ] as const) {
    await raw(
      `insert into ${table("clients")} (id,organization_id,name,company,contact_name,contact_email,status,created_at,updated_at,deleted_at)
      select $1||'-c-'||n,$1,case when n%997=0 then 'Needle client ' else 'Client ' end||lpad(n::text,7,'0'),'Company '||n,'Contact '||n,'contact'||n||'@performance.invalid',case when n%13=0 then 'inactive' else 'active' end,
      timestamp '2025-01-01'+n*interval '1 minute',timestamp '2026-01-01'+n*interval '1 minute',case when n%17=0 then timestamp '2026-02-01' else null end from generate_series(1,$2::integer) n`,
      [org, clients],
    );
    await raw(
      `insert into ${table("projects")} (id,organization_id,client_id,name,status,priority,start_date,created_at,updated_at,deleted_at)
      select $1||'-p-'||n,$1,$1||'-c-'||(1+(n-1)%$3::integer),case when n%997=0 then 'Needle project ' else 'Project ' end||lpad(n::text,7,'0'),case when n%13=0 then 'on_hold' else 'planning' end,'medium',timestamp '2025-01-01'+n*interval '1 minute',timestamp '2025-01-01'+n*interval '1 minute',timestamp '2026-01-01'+n*interval '1 minute',case when n%19=0 then timestamp '2026-02-01' else null end from generate_series(1,$2::integer) n`,
      [org, projects, clients],
    );
    await raw(
      `insert into ${table("tasks")} (id,organization_id,project_id,title,status,position,created_at,updated_at,deleted_at)
      select $1||'-t-'||n,$1,$1||'-p-'||(1+(n-1)%$3::integer),case when n%997=0 then 'Needle task ' else 'Task ' end||lpad(n::text,7,'0'),case when n%13=0 then 'blocked' else 'todo' end,n%100,
      timestamp '2025-01-01'+n*interval '1 minute',timestamp '2026-01-01'+n*interval '1 minute',case when n%23=0 then timestamp '2026-02-01' else null end from generate_series(1,$2::integer) n`,
      [org, tasks, projects],
    );
    await raw(
      `insert into ${table("task_comments")} (id,organization_id,task_id,author_user_id,body) select $1||'-comment-'||n,$1,$1||'-t-'||(1+(n-1)%$3::integer),'perf-user','Fixture comment' from generate_series(1,$2::integer) n`,
      [org, tasks * 2, tasks],
    );
    await raw(
      `insert into ${table("task_attachments")} (id,organization_id,task_id,storage_provider,storage_key,file_name) select $1||'-attachment-'||n,$1,$1||'-t-'||n,'fixture',$1||'-asset-'||n,'Fixture attachment' from generate_series(1,$2::integer) n`,
      [org, tasks],
    );
    await raw(
      `insert into ${table("project_files")} (id,organization_id,project_id,storage_provider,storage_key,storage_url,file_name,created_at) select $1||'-file-'||n,$1,$1||'-p-'||(1+(n-1)%$3::integer),'fixture',$1||'-file-key-'||n,'https://fixture.invalid/file',case when n%997=0 then 'Needle file ' else 'File ' end||n,timestamp '2026-01-01'+n*interval '1 minute' from generate_series(1,$2::integer) n`,
      [org, files, projects],
    );
  }
  for (const name of workTables) await raw(`vacuum (analyze) ${table(name)}`);
}
const cases: { name: string; calls: number; run: () => Promise<unknown> }[] = [
  {
    name: "clients-default",
    calls: 3,
    run: () => listClientsForUser("perf-user", { pageSize: 50 }),
  },
  {
    name: "clients-status-date",
    calls: 3,
    run: () =>
      listClientsForUser("perf-user", {
        pageSize: 50,
        status: "inactive",
        dateFrom: new Date("2025-01-03"),
      }),
  },
  {
    name: "clients-search",
    calls: 3,
    run: () => listClientsForUser("perf-user", { pageSize: 50, query: "needle" }),
  },
  {
    name: "projects-default",
    calls: 2,
    run: () => listProjectsForUser("perf-user", { pageSize: 50 }),
  },
  {
    name: "projects-status",
    calls: 2,
    run: () => listProjectsForUser("perf-user", { pageSize: 50, status: "on_hold" }),
  },
  {
    name: "projects-search",
    calls: 2,
    run: () => listProjectsForUser("perf-user", { pageSize: 50, query: "needle" }),
  },
  { name: "tasks-default", calls: 2, run: () => listTasksForUser("perf-user", { pageSize: 50 }) },
  {
    name: "tasks-status",
    calls: 2,
    run: () => listTasksForUser("perf-user", { pageSize: 50, status: "blocked" }),
  },
  {
    name: "tasks-search",
    calls: 2,
    run: () => listTasksForUser("perf-user", { pageSize: 50, q: "needle" }),
  },
  {
    name: "tasks-max-offset",
    calls: 2,
    run: () => listTasksForUser("perf-user", { pageSize: 50, page: 201 }),
  },
  {
    name: "files-default",
    calls: 2,
    run: () => listAllFilesForUser("perf-user", { pageSize: 50 }),
  },
  {
    name: "files-search",
    calls: 2,
    run: () => listAllFilesForUser("perf-user", { pageSize: 50, query: "needle" }),
  },
  {
    name: "tasks-project",
    calls: 2,
    run: () => listTasksForUser("perf-user", { pageSize: 50, projectId: "perf-large-p-1" }),
  },
  {
    name: "tasks-short-search",
    calls: 2,
    run: () => listTasksForUser("perf-user", { pageSize: 50, q: "ta" }),
  },
  {
    name: "files-project",
    calls: 2,
    run: () => listAllFilesForUser("perf-user", { pageSize: 50, projectId: "perf-large-p-1" }),
  },
];
type Plan = { "Execution Time": number; Plan: Record<string, unknown>; [key: string]: unknown };
async function measure(samples = 1, selectedCases = cases) {
  const measured = [];
  for (const item of selectedCases) {
    const runs = [];
    for (let sample = 0; sample < samples; sample++) {
      const started = performance.now();
      const { value, queries } = await captureQueries(item.run);
      const serviceWallMs = performance.now() - started;
      const collections =
        value && typeof value === "object"
          ? (Object.values(value).filter(Array.isArray) as { id: string }[][])
          : [];
      for (const collection of collections) {
        expect(collection.length, `${item.name} page bound`).toBeLessThanOrEqual(50);
        for (const row of collection)
          expect(
            row.id.startsWith(principal.organizationId + "-"),
            `${item.name} tenant result`,
          ).toBe(true);
      }
      expect(queries.length, `${item.name} SQL round trips`).toBeLessThanOrEqual(item.calls);
      const plans = [];
      for (const query of queries) {
        const explain = await explainScopedQuery(query.sql, query.params);
        const plan = (explain[0]["QUERY PLAN"] as Plan[])[0];
        plans.push({
          sql: query.sql.replaceAll(schema, "cf054_fixture"),
          params: query.params,
          plan,
        });
      }
      runs.push({
        name: item.name,
        queries: queries.length,
        serviceWallMs,
        returnedRows: collections[0]?.length ?? 0,
        databaseMs: plans.reduce((sum, p) => sum + p.plan["Execution Time"], 0),
        resultHash: createHash("sha256").update(JSON.stringify(value)).digest("hex"),
        plans,
      });
    }
    const worst = runs.reduce((a, b) => (a.databaseMs > b.databaseMs ? a : b));
    for (const run of runs) expect(run.resultHash, item.name).toBe(worst.resultHash);
    measured.push({
      ...worst,
      serviceWallMs: Math.max(...runs.map((r) => r.serviceWallMs)),
      databaseSamplesMs: runs.map((r) => r.databaseMs),
      serviceSamplesMs: runs.map((r) => r.serviceWallMs),
    });
  }
  return measured;
}
async function measureSmall(samples = 1) {
  principal.organizationId = "perf-small";
  try {
    return await measure(
      samples,
      cases.filter((c) => c.name.endsWith("-default")),
    );
  } finally {
    principal.organizationId = "perf-large";
  }
}
beforeAll(async () => {
  await setup();
  await seed();
});
afterAll(cleanup);
it("captures representative actual service plans before and after candidate indexes", async () => {
  const before = await measure();
  const smallBefore = await measureSmall();
  const report: Record<string, unknown> = {
    dataset: {
      large: { clients: 5000, projects: 10000, tasks: 50000, files: 5000 },
      foreign: { clients: 5000, projects: 10000, tasks: 50000, files: 5000 },
      small: { clients: 40, projects: 80, tasks: 400, files: 40 },
    },
    serverVersion: (await rows("show server_version"))[0],
    before,
    smallBefore,
  };
  if (process.env.CLIENTFLOW_PERFORMANCE_BASELINE_ONLY !== "1") {
    await applyWorkQueryIndexMigration();
    for (const name of workTables) await raw(`vacuum (analyze) ${table(name)}`);
    const after = await measure(3);
    const smallAfter = await measureSmall(3);
    for (let i = 0; i < smallAfter.length; i++)
      expect(smallAfter[i].resultHash, smallAfter[i].name).toBe(smallBefore[i].resultHash);
    report.smallAfter = smallAfter;
    for (let i = 0; i < before.length; i++)
      expect(after[i].resultHash, after[i].name).toBe(before[i].resultHash);
    for (const result of after) {
      expect(result.databaseMs, `${result.name} database execution budget`).toBeLessThan(500);
      expect(result.serviceWallMs, `${result.name} fixture service latency budget`).toBeLessThan(
        5000,
      );
      if (result.name.startsWith("tasks-")) {
        const nodes = planNodes(result.plans.map((p) => p.plan));
        for (const node of nodes.filter(
          (n) =>
            ["task_comments", "task_attachments", "task_assignees"].includes(
              String(n["Relation Name"]),
            ) && n["Alias"] !== "filter_assignee",
        ))
          expect(
            Number(node["Actual Loops"]),
            `${result.name} page-only enrichment`,
          ).toBeLessThanOrEqual(50);
      }
    }
    const originalText = await readFile(
      "test-results/performance/cf054-original-query-plans.json",
      "utf8",
    ).catch(() => null);
    if (originalText) {
      const original = JSON.parse(originalText) as { before: typeof before };
      for (const old of original.before)
        expect(after.find((r) => r.name === old.name)?.resultHash, old.name).toBe(old.resultHash);
      report.original = original.before;
    }
    report.indexStorage = await rows(
      `select c.relname as index_name,pg_relation_size(c.oid)::text as bytes from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=$1 and c.relkind='i' and c.relname like 'cf054_%' order by c.relname`,
      [schema],
    );
    expect(
      (report.indexStorage as { bytes: string }[]).reduce((sum, row) => sum + Number(row.bytes), 0),
      "candidate index storage budget",
    ).toBeLessThan(64 * 1024 * 1024);
    report.after = after;
    await raw(
      `insert into ${table("task_assignees")} (id,task_id,user_id) select 'perf-assignment-'||id,id,'perf-user' from ${table("tasks")} where organization_id='perf-large'`,
    );
    await raw(
      `update ${table("tasks")} set assignee_user_id='perf-user' where organization_id='perf-large'`,
    );
    await raw(
      `update ${table("tasks")} set parent_task_id='perf-large-t-'||(regexp_replace(id,'^perf-large-t-','')::integer-10000) where organization_id='perf-large' and regexp_replace(id,'^perf-large-t-','')::integer>10000 and regexp_replace(id,'^perf-large-t-','')::integer%10=0`,
    );
    await raw(`vacuum (analyze) ${table("task_assignees")}`);
    await raw(`vacuum (analyze) ${table("tasks")}`);
    const assignmentCases = [
      ...cases.filter((c) =>
        ["tasks-default", "tasks-search", "tasks-max-offset"].includes(c.name),
      ),
      {
        name: "tasks-assignee-filter",
        calls: 2,
        run: () => listTasksForUser("perf-user", { pageSize: 50, assigneeUserIds: ["perf-user"] }),
      },
    ];
    const assignmentHeavy = await measure(3, assignmentCases);
    for (const result of [...smallAfter, ...assignmentHeavy]) {
      expect(result.databaseMs, result.name).toBeLessThan(500);
      expect(result.serviceWallMs, result.name).toBeLessThan(5000);
    }
    report.assignmentHeavy = assignmentHeavy;
    report.assignmentHeavyProfile = { assignments: 50000, childTasks: 4000 };
  }
  await mkdir("test-results/performance", { recursive: true });
  await writeFile(
    "test-results/performance/cf054-work-query-plans.json",
    JSON.stringify(report, null, 2).replaceAll(schema, "cf054_fixture") + "\n",
  );
  console.log(
    JSON.stringify({
      before: before.map(({ name, databaseMs, queries }) => ({ name, databaseMs, queries })),
      after: report.after
        ? (report.after as typeof before).map(({ name, databaseMs, queries }) => ({
            name,
            databaseMs,
            queries,
          }))
        : undefined,
    }),
  );
});

function planNodes(value: unknown): Record<string, unknown>[] {
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  return [...(record["Node Type"] ? [record] : []), ...Object.values(record).flatMap(planNodes)];
}
