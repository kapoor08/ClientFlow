// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  context: vi.fn(),
  session: vi.fn(),
  audit: vi.fn(),
  batch: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return {
    db: Object.assign(
      drizzle((sql, params, method) => mocks.execute(sql, params, method)),
      { batch: mocks.batch },
    ),
  };
});
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: mocks.audit }));
vi.mock("@/server/auth/api-key-auth", () => ({ validateApiKey: vi.fn() }));
vi.mock("@/server/security/ip-allowlist", () => ({
  assertIpAllowedForUser: vi.fn(),
  assertIpAllowedForOrg: vi.fn(),
  IpAllowlistError: class extends Error {},
}));
vi.mock("@/server/subscription/plan-enforcement", () => ({
  PlanLimitError: class extends Error {},
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
import {
  logTimeForUser,
  listTimeEntriesForTask,
  listTimeEntriesForProject,
  listTimeEntriesForOrg,
  getOrgTimeSummary,
  getProjectTimeSummary,
  deleteTimeEntryForUser,
} from "@/server/time-entries";
import { POST, GET } from "@/app/api/time-entries/route";
import { DELETE } from "@/app/api/time-entries/[id]/route";
import { GET as accessApi } from "@/app/api/time-entries/access/route";
import { TimeEntryError } from "@/server/time-entries-errors";
import { getAnalyticsSummaryForUser } from "@/server/analytics";
import { DEFAULT_ROLE_PERMISSIONS, type RolePermissionsConfig } from "@/config/role-permissions";
let role: string | null;
let overrides: Record<string, unknown> | null;
let roleConfig: RolePermissionsConfig | null;
let failAudit: boolean;
let zeroDelete: boolean;
type Entry = {
  id: string;
  org: string;
  project: string;
  task: string | null;
  actor: string;
  minutes: number;
};
let entries: Entry[];
const inserts: string[] = [];
const taskAudits: unknown[][] = [];
const projects = [
  { id: "project-a", org: "org-a", name: "Project A" },
  { id: "project-a2", org: "org-a", name: "Project A2" },
  { id: "project-b", org: "org-b", name: "Private Project B" },
  { id: "deleted-project", org: "org-a", name: "Deleted", deleted: true },
];
const tasks = [
  { id: "task-a", org: "org-a", project: "project-a", title: "Task A" },
  { id: "task-a2", org: "org-a", project: "project-a2", title: "Other project task" },
  { id: "task-b", org: "org-b", project: "project-b", title: "Private Task B" },
  { id: "deleted-task", org: "org-a", project: "project-a", title: "Deleted task", deleted: true },
];
const date = new Date().toISOString();
function eq(sql: string, params: unknown[], table: string, column: string, optional = false) {
  const match = sql.match(new RegExp(`"${table}"\\."${column}" = \\$(\\d+)`));
  if (!optional) expect(match, `${table}.${column}`).not.toBeNull();
  return match ? params[Number(match[1]) - 1] : undefined;
}
function valid(entry: Entry) {
  return (
    entry.minutes > 0 &&
    projects.some((p) => p.id === entry.project && p.org === entry.org) &&
    (!entry.task ||
      tasks.some((t) => t.id === entry.task && t.org === entry.org && t.project === entry.project))
  );
}
function execute(sql: string, params: unknown[]) {
  const insert = sql.match(/^insert into "(\w+)" \(([^)]+)\) values \(([^)]+)\)/);
  if (insert) {
    inserts.push(insert[1]);
    if (insert[1] === "task_audit_logs") {
      if (failAudit) throw new Error("Audit storage failed");
      taskAudits.push(params);
      return { rows: [] };
    }
    expect(insert[1]).toBe("time_entries");
    const cols = [...insert[2].matchAll(/"(\w+)"/g)].map((x) => x[1]);
    const vals = insert[3].split(",").map((x) => {
      const m = x.match(/\$(\d+)/);
      return m ? params[Number(m[1]) - 1] : undefined;
    });
    const data = Object.fromEntries(cols.map((c, i) => [c, vals[i]]));
    entries.push({
      id: data.id as string,
      org: data.organization_id as string,
      project: data.project_id as string,
      task: data.task_id as string | null,
      actor: data.user_id as string,
      minutes: data.minutes as number,
    });
    return { rows: [] };
  }
  const org = eq(
    sql,
    params,
    sql.includes('from "projects"') && !sql.includes('from "time_entries"')
      ? "projects"
      : sql.includes('from "tasks"') && !sql.includes('from "time_entries"')
        ? "tasks"
        : "time_entries",
    "organization_id",
  );
  if (sql.startsWith('delete from "time_entries"')) {
    const id = eq(sql, params, "time_entries", "id"),
      actor = eq(sql, params, "time_entries", "user_id", true);
    const index = entries.findIndex(
      (e) => e.id === id && e.org === org && (!actor || e.actor === actor),
    );
    if (index < 0 || zeroDelete) return { rows: [] };
    const [removed] = entries.splice(index, 1);
    return { rows: [[removed.id]] };
  }
  if (sql.includes('from "projects"') && !sql.includes('from "time_entries"')) {
    expect(sql).toContain('"projects"."deleted_at" is null');
    const id = eq(sql, params, "projects", "id");
    const p = projects.find((p) => p.id === id && p.org === org && !p.deleted);
    return { rows: p ? [[p.id, p.name]] : [] };
  }
  if (sql.includes('from "tasks"') && !sql.includes('from "time_entries"')) {
    expect(sql).toContain('"tasks"."deleted_at" is null');
    const id = eq(sql, params, "tasks", "id"),
      project = eq(sql, params, "tasks", "project_id");
    const t = tasks.find(
      (t) => t.id === id && t.org === org && t.project === project && !t.deleted,
    );
    return { rows: t ? [[t.title]] : [] };
  }
  expect(sql).toContain('from "time_entries"');
  const id = eq(sql, params, "time_entries", "id", true);
  if (id) {
    const entry = entries.find((e) => e.id === id && e.org === org);
    return { rows: entry ? [[entry.id, entry.actor]] : [] };
  }
  expect(sql).toContain("time_project.organization_id");
  expect(sql).toContain("time_task.organization_id");
  expect(sql).toContain('time_task.project_id = "time_entries"."project_id"');
  const project = eq(sql, params, "time_entries", "project_id", true),
    task = eq(sql, params, "time_entries", "task_id", true);
  const rows = entries.filter(
    (e) =>
      e.org === org &&
      (!project || e.project === project) &&
      (!task || e.task === task) &&
      valid(e),
  );
  const sum = rows.reduce((n, e) => n + e.minutes, 0);
  if (sql.startsWith("select count(")) return { rows: [[rows.length, sum]] };
  if (sql.includes("case when")) return { rows: [[sum, sum, sum]] };
  if (sql.startsWith("select coalesce(")) return { rows: [[sum, rows.length]] };
  const selected = sql.slice(0, sql.indexOf(' from "time_entries"'));
  const masked = selected.includes("NULL");
  const orgList = selected.includes('"projects"."name"');
  return {
    rows: rows.map((e) => {
      const p = projects.find((p) => p.id === e.project)!,
        t = tasks.find((t) => t.id === e.task);
      return orgList
        ? [
            e.id,
            e.project,
            p.deleted ? null : p.name,
            masked ? null : e.task,
            masked || t?.deleted ? null : (t?.title ?? null),
            e.actor,
            "Member",
            e.minutes,
            null,
            date,
            date,
          ]
        : [
            e.id,
            e.project,
            masked ? null : e.task,
            masked || t?.deleted ? null : (t?.title ?? null),
            e.actor,
            "Member",
            e.minutes,
            null,
            date,
            date,
          ];
    }),
  };
}
const input = { projectId: "project-a", taskId: "task-a", minutes: 30 };
function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/time-entries", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}
function noChanges() {
  expect(inserts).toEqual([]);
  expect(mocks.batch).not.toHaveBeenCalled();
  expect(mocks.audit).not.toHaveBeenCalled();
}
const reads = [
  () => listTimeEntriesForProject("actor-a", "project-a"),
  () => listTimeEntriesForTask("actor-a", "task-a"),
  () => listTimeEntriesForOrg("actor-a"),
  () => getOrgTimeSummary("actor-a"),
  () => getProjectTimeSummary("actor-a", "project-a"),
];
describe("CF-016 time-entry relationship and permission boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    inserts.length = 0;
    taskAudits.length = 0;
    role = "member";
    overrides = null;
    roleConfig = null;
    failAudit = false;
    zeroDelete = false;
    entries = [
      {
        id: "entry-a",
        org: "org-a",
        project: "project-a",
        task: "task-a",
        actor: "actor-a",
        minutes: 30,
      },
      {
        id: "entry-peer",
        org: "org-a",
        project: "project-a",
        task: null,
        actor: "peer-a",
        minutes: 15,
      },
      {
        id: "entry-b",
        org: "org-b",
        project: "project-b",
        task: "task-b",
        actor: "actor-b",
        minutes: 90,
      },
      {
        id: "bad-project",
        org: "org-a",
        project: "project-b",
        task: null,
        actor: "actor-a",
        minutes: 1,
      },
      {
        id: "bad-task",
        org: "org-a",
        project: "project-a",
        task: "task-b",
        actor: "actor-a",
        minutes: 1,
      },
      {
        id: "bad-pair",
        org: "org-a",
        project: "project-a",
        task: "task-a2",
        actor: "actor-a",
        minutes: 1,
      },
      {
        id: "deleted-task-entry",
        org: "org-a",
        project: "project-a",
        task: "deleted-task",
        actor: "actor-a",
        minutes: 1,
      },
      {
        id: "deleted-project-entry",
        org: "org-a",
        project: "deleted-project",
        task: null,
        actor: "actor-a",
        minutes: 1,
      },
      {
        id: "negative-entry",
        org: "org-a",
        project: "project-a",
        task: null,
        actor: "actor-a",
        minutes: -1,
      },
    ];
    mocks.context.mockImplementation(async () => ({
      organizationId: "org-a",
      roleKey: role,
      rolePermissionsConfig: roleConfig,
      memberPermissionOverrides: overrides,
      canManageSettings: role === "owner" || role === "admin",
      ssoConfig: { clientSecret: "never-return-this" },
    }));
    mocks.session.mockResolvedValue({ user: { id: "actor-a" } });
    mocks.audit.mockResolvedValue(undefined);
    mocks.execute.mockImplementation(execute);
    mocks.batch.mockImplementation(async (queries) => {
      const snapshot = structuredClone(entries),
        logs = structuredClone(taskAudits);
      try {
        const results = [];
        for (const query of queries) results.push(await query);
        return results;
      } catch (error) {
        entries = snapshot;
        taskAudits.splice(0, taskAudits.length, ...logs);
        throw error;
      }
    });
  });
  for (const changes of [
    { projectId: "project-b" },
    { projectId: "deleted-project" },
    { projectId: "missing" },
    { taskId: "task-b" },
    { taskId: "task-a2" },
    { taskId: "deleted-task" },
    { taskId: "missing" },
  ])
    it.each(["service", "api"])(
      `rejects ${JSON.stringify(changes)} through %s before persistence/audit`,
      async (path) => {
        const data = { ...input, ...changes },
          before = structuredClone(entries);
        if (path === "service")
          await expect(logTimeForUser("actor-a", data)).rejects.toBeInstanceOf(TimeEntryError);
        else {
          const r = await post(data);
          expect(r.status).toBe(422);
          expect(await r.json()).toMatchObject({ code: "INVALID_TIME_ENTRY_REFERENCE" });
        }
        expect(entries).toEqual(before);
        noChanges();
      },
    );
  it.each([undefined, null])("permits project-only time with taskId=%s", async (taskId) => {
    const r = await post({ ...input, taskId, userId: "actor-b", organizationId: "org-b" });
    expect(r.status).toBe(201);
    expect(entries.at(-1)).toMatchObject({
      org: "org-a",
      actor: "actor-a",
      project: "project-a",
      task: null,
      minutes: 30,
    });
    expect(taskAudits).toHaveLength(0);
  });
  it("valid task logging writes only matching tenant/project and both records in one batch", async () => {
    expect((await post(input)).status).toBe(201);
    expect(entries.at(-1)).toMatchObject({
      org: "org-a",
      project: "project-a",
      task: "task-a",
      actor: "actor-a",
    });
    expect(mocks.batch).toHaveBeenCalledTimes(1);
    expect(taskAudits).toHaveLength(1);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-a",
        metadata: expect.objectContaining({ task: "Task A", project: "Project A" }),
      }),
    );
  });
  it.each([
    { minutes: 0 },
    { minutes: -1 },
    { minutes: 1.5 },
    { minutes: "30" },
    { minutes: null },
    { minutes: 2147483648 },
    { taskId: "" },
    { taskId: false },
    { projectId: "" },
    { loggedAt: "bad-date" },
    { loggedAt: null },
    { description: [] },
  ])("rejects malformed write %j", async (changes) => {
    expect((await post({ ...input, ...changes })).status).toBe(422);
    noChanges();
  });
  it.each([NaN, Infinity, -Infinity])(
    "direct duration %s cannot bypass validation",
    async (minutes) => {
      await expect(logTimeForUser("actor-a", { ...input, minutes })).rejects.toMatchObject({
        code: "INVALID_TIME_ENTRY",
      });
      noChanges();
    },
  );
  it("malformed JSON is 400", async () => {
    expect(
      (await POST(new Request("http://localhost/api/time-entries", { method: "POST", body: "{" })))
        .status,
    ).toBe(400);
    noChanges();
  });
  it.each(["owner", "admin", "manager", "member"])(
    "default role %s can log time",
    async (value) => {
      role = value;
      await logTimeForUser("actor-a", input);
      expect(entries.at(-1)?.minutes).toBe(30);
    },
  );
  for (const value of ["client", "unknown", null])
    it(`role ${value} cannot log or read workspace time despite stray overrides`, async () => {
      role = value;
      overrides = {
        "time-tracking": { visible: true, canCreate: true },
        projects: { visible: true },
        tasks: { visible: true },
      };
      expect((await post(input)).status).toBe(403);
      for (const read of reads)
        await expect(read()).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      expect(mocks.execute).not.toHaveBeenCalled();
      noChanges();
    });
  it.each([
    { "time-tracking": { visible: false } },
    { "time-tracking": { canCreate: false } },
    { projects: { visible: false } },
    { tasks: { visible: false } },
  ])("logging honors personal denial %j", async (value) => {
    overrides = value;
    expect((await post(input)).status).toBe(403);
    expect(mocks.execute).not.toHaveBeenCalled();
    noChanges();
  });
  it("logging authority is independent from editing the task", async () => {
    overrides = { tasks: { canEdit: false } };
    expect((await post(input)).status).toBe(201);
  });
  it("a hidden task module still permits authorized project-only time", async () => {
    overrides = { tasks: { visible: false } };
    expect((await post({ ...input, taskId: null })).status).toBe(201);
  });
  it("a member creation grant can override a role/default denial", async () => {
    roleConfig = {
      ...DEFAULT_ROLE_PERMISSIONS,
      member: {
        ...DEFAULT_ROLE_PERMISSIONS.member,
        "time-tracking": { visible: true, canCreate: false, canEdit: false, canDelete: false },
      },
    };
    overrides = { "time-tracking": { visible: true, canCreate: true } };
    expect((await post(input)).status).toBe(201);
  });
  it("reads exclude malformed links but retain valid history with deleted names masked", async () => {
    const project = await listTimeEntriesForProject("actor-a", "project-a"),
      task = await listTimeEntriesForTask("actor-a", "task-a"),
      org = await listTimeEntriesForOrg("actor-a");
    expect(project?.map((e) => e.id)).toEqual(["entry-a", "entry-peer", "deleted-task-entry"]);
    expect(task?.map((e) => e.id)).toEqual(["entry-a"]);
    expect(org?.entries.map((e) => e.id)).toEqual([
      "entry-a",
      "entry-peer",
      "deleted-task-entry",
      "deleted-project-entry",
    ]);
    expect(org?.entries.find((e) => e.id === "deleted-task-entry")?.taskTitle).toBeNull();
    expect(org?.entries.find((e) => e.id === "deleted-project-entry")?.projectName).toBeNull();
    expect(org?.totalMinutes).toBe(47);
    expect(await getOrgTimeSummary("actor-a")).toEqual({
      weekMinutes: 47,
      monthMinutes: 47,
      allTimeMinutes: 47,
    });
    expect(await getProjectTimeSummary("actor-a", "project-a")).toEqual({
      totalMinutes: 46,
      entryCount: 3,
    });
  });
  it("project time masks task identifiers/titles when tasks are hidden", async () => {
    overrides = { tasks: { visible: false } };
    const list = await listTimeEntriesForOrg("actor-a");
    expect(list?.entries[0]).toMatchObject({ taskId: null, taskTitle: null });
    await expect(listTimeEntriesForTask("actor-a", "task-a")).rejects.toMatchObject({
      moduleKey: "tasks",
    });
  });
  it("each read entry point rejects a personal module denial before SQL", async () => {
    overrides = { "time-tracking": { visible: false } };
    for (const read of reads)
      await expect(read()).rejects.toMatchObject({ moduleKey: "time-tracking" });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("direct GET propagates read denials", async () => {
    overrides = { "time-tracking": { visible: false } };
    expect((await GET(new NextRequest("http://localhost/api/time-entries?scope=org"))).status).toBe(
      403,
    );
  });
  it("analytics cannot bypass hidden time-tracking visibility", async () => {
    role = "manager";
    overrides = { "time-tracking": { visible: false } };
    await expect(getAnalyticsSummaryForUser("actor-a")).rejects.toMatchObject({
      moduleKey: "time-tracking",
    });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("permission metadata exposes capabilities without organization secrets", async () => {
    const r = await accessApi();
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body).toMatchObject({
      access: { visible: true, canCreate: true, canDelete: true, canDeleteOthers: false },
    });
    expect(JSON.stringify(body)).not.toContain("never-return-this");
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it.each(["owner", "admin"])("%s can delete another member's entry", async (value) => {
    role = value;
    await deleteTimeEntryForUser("actor-a", "entry-peer");
    expect(entries.some((e) => e.id === "entry-peer")).toBe(false);
  });
  it("a member can delete their own entry", async () => {
    await deleteTimeEntryForUser("actor-a", "entry-a");
    expect(entries.some((e) => e.id === "entry-a")).toBe(false);
  });
  it.each(["member", "manager"])("%s cannot delete another member's entry", async (value) => {
    role = value;
    expect(
      (
        await DELETE(new Request("http://localhost"), {
          params: Promise.resolve({ id: "entry-peer" }),
        })
      ).status,
    ).toBe(403);
    expect(entries.some((e) => e.id === "entry-peer")).toBe(true);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("a personal delete denial also protects one's own entry", async () => {
    overrides = { "time-tracking": { canDelete: false } };
    await expect(deleteTimeEntryForUser("actor-a", "entry-a")).rejects.toMatchObject({
      action: "delete",
    });
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("foreign entry deletion cannot change tenant B", async () => {
    await expect(deleteTimeEntryForUser("actor-a", "entry-b")).rejects.toMatchObject({
      status: 404,
    });
    expect(entries.some((e) => e.id === "entry-b")).toBe(true);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("a zero-row delete cannot emit a false audit", async () => {
    zeroDelete = true;
    await expect(deleteTimeEntryForUser("actor-a", "entry-a")).rejects.toMatchObject({
      status: 404,
    });
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("a failed task-audit batch retains no partial time entry", async () => {
    failAudit = true;
    const before = structuredClone(entries);
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await post(input)).status).toBe(500);
      expect(entries).toEqual(before);
      expect(taskAudits).toHaveLength(0);
      expect(mocks.audit).not.toHaveBeenCalled();
    } finally {
      output.mockRestore();
    }
  });
  it("unauthenticated logging is denied before any entity query", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await post(input)).status).toBe(401);
    expect(mocks.execute).not.toHaveBeenCalled();
    noChanges();
  });
});
