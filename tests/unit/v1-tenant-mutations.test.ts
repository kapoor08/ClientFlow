// SQL triggers are exercised in the PostgreSQL suite; these fakes test authorization and input handling.
vi.mock("@/server/outbox/commit", async () => {
  const { db } = await import("@/server/db/client");
  return {
    commitDomainMutation: vi.fn(
      async (_actor: unknown, query: PromiseLike<unknown>) => await query,
    ),
    commitDomainBatch: vi.fn(async (_actor: unknown, queries: never) => await db.batch(queries)),
    commitTenantMutation: vi.fn(
      async (_organization: unknown, _actor: unknown, query: PromiseLike<unknown>) => await query,
    ),
    commitTenantBatch: vi.fn(
      async (_organization: unknown, _actor: unknown, queries: never) => await db.batch(queries),
    ),
  };
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  key: vi.fn(),
  rate: vi.fn(),
  usage: vi.fn(),
  session: vi.fn(),
  audit: vi.fn(),
  webhook: vi.fn(),
  clientCap: vi.fn(),
  projectCap: vi.fn(),
  taskCap: vi.fn(),
  taskUsage: vi.fn(),
  lookup: vi.fn(),
  record: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return { db: drizzle((sql, params, method) => mocks.execute(sql, params, method)) };
});
vi.mock("@/server/auth/api-key-auth", () => ({
  validateApiKey: mocks.key,
  markApiKeyUsed: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/server/auth/organization-api-access", () => ({
  assertOrganizationApiAccess: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/rate-limit", () => ({
  apiKeyRatelimit: { limit: mocks.rate },
  incrementApiKeyMonthlyUsage: mocks.usage,
}));
vi.mock("@/server/security/ip-allowlist", () => ({
  assertIpAllowedForOrg: vi.fn(),
  assertIpAllowedForUser: vi.fn(),
  IpAllowlistError: class extends Error {},
}));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: mocks.audit }));
vi.mock("@/server/webhooks/dispatch", () => ({ dispatchWebhookEvent: mocks.webhook }));
vi.mock("@/server/subscription/plan-enforcement", () => ({
  enforceClientCap: mocks.clientCap,
  enforceProjectCap: mocks.projectCap,
  enforceTaskCreationLimit: mocks.taskCap,
  recordTaskCreationUsage: mocks.taskUsage,
  PlanLimitError: class extends Error {},
}));
vi.mock("@/server/api/idempotency", () => ({
  claimIdempotencyKey: mocks.lookup,
  commitIdempotentMutation: mocks.record,
  releaseIdempotencyClaim: vi.fn().mockResolvedValue(undefined),
  idempotencyUnavailable: () => new Error("Idempotency unavailable"),
}));
import { createProjectV1, createTaskV1 } from "@/server/api/v1-mutations";
import { POST as projectPost } from "@/app/api/v1/projects/route";
import { POST as taskPost } from "@/app/api/v1/tasks/route";
import { ApiError } from "@/server/api/helpers";
type Org = "a" | "b";
const persisted: { table: string; data: Record<string, unknown> }[] = [];
const cached = new Map<string, { raw: string; status: number; body: unknown }>();
const events: string[] = [];
let noColumns: boolean;
function equals(sql: string, params: unknown[], table: string, column: string) {
  const match = sql.match(new RegExp(`"${table}"\\."${column}" = \\$(\\d+)`));
  expect(match, `Missing ${table}.${column} equality`).not.toBeNull();
  return params[Number(match![1]) - 1];
}
function execute(sql: string, params: unknown[]) {
  const insert = sql.match(/^insert into "(\w+)" \(([^)]+)\) values \(([^)]+)\)/);
  if (insert) {
    const columns = [...insert[2].matchAll(/"(\w+)"/g)].map((match) => match[1]);
    const values = insert[3].split(",").map((token) => {
      const match = token.match(/\$(\d+)/);
      return match ? params[Number(match[1]) - 1] : undefined;
    });
    persisted.push({
      table: insert[1],
      data: Object.fromEntries(columns.map((column, index) => [column, values[index]])),
    });
    events.push(`insert:${insert[1]}`);
    return { rows: [] };
  }
  const table = sql.match(/from "(\w+)"/)?.[1];
  expect(table).toBeTruthy();
  events.push(`read:${table}`);
  const org = equals(sql, params, table!, "organization_id");
  if (table === "clients" || table === "projects") {
    expect(sql).toContain(`"${table}"."deleted_at" is null`);
    const id = equals(sql, params, table, "id");
    const prefix = table === "clients" ? "client" : "project";
    return {
      rows: ["a", "b"]
        .filter((suffix) => org === `org-${suffix}` && id === `${prefix}-${suffix}`)
        .map((suffix) => [`${prefix}-${suffix}`]),
    };
  }
  if (table === "task_board_columns")
    return { rows: noColumns ? [] : [[org === "org-a" ? "column-a" : "column-b"]] };
  if (table === "organization_memberships") {
    expect(equals(sql, params, table, "status")).toBe("active");
    expect(sql).toContain('"user"."is_suspended"');
    expect(sql).toContain('"user"."deleted_at" is null');
    return {
      rows: ["a", "b"]
        .filter((suffix) => org === `org-${suffix}` && params.includes(`member-${suffix}`))
        .map((suffix) => [`member-${suffix}`, `Member ${suffix}`]),
    };
  }
  throw new Error(`Unexpected query ${table}`);
}
const resources = [
  {
    name: "projects",
    parent: "client",
    field: "clientId",
    post: projectPost,
    call: (org: string, id: string) => createProjectV1(org, { name: "Project", clientId: id }),
    payload: (id: string) => ({ name: "Project", clientId: id }),
    cap: mocks.projectCap,
  },
  {
    name: "tasks",
    parent: "project",
    field: "projectId",
    post: taskPost,
    call: (org: string, id: string) => createTaskV1(org, { title: "Task", projectId: id }),
    payload: (id: string) => ({ title: "Task", projectId: id }),
    cap: mocks.taskCap,
  },
] as const;
function request(resource: string, body: unknown, org: Org = "a", idempotency?: string) {
  return new NextRequest(`http://localhost/api/v1/${resource}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": `key-${org}`,
      ...(idempotency ? { "idempotency-key": idempotency } : {}),
    },
    body: JSON.stringify(body),
  });
}
function noBusinessEffects() {
  expect(persisted).toEqual([]);
  expect(mocks.clientCap).not.toHaveBeenCalled();
  expect(mocks.projectCap).not.toHaveBeenCalled();
  expect(mocks.taskCap).not.toHaveBeenCalled();
  expect(mocks.audit).not.toHaveBeenCalled();
  expect(mocks.webhook).not.toHaveBeenCalled();
  expect(mocks.record).not.toHaveBeenCalled();
  expect(mocks.taskUsage).not.toHaveBeenCalled();
}
describe("CF-014 API-key mutation tenant boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    persisted.length = 0;
    events.length = 0;
    cached.clear();
    noColumns = false;
    mocks.execute.mockImplementation(execute);
    mocks.key.mockImplementation(async (key) =>
      key === "key-a" || key === "key-b"
        ? { organizationId: `org-${key.slice(-1)}`, keyId: key }
        : null,
    );
    mocks.rate.mockResolvedValue({ success: true });
    mocks.usage.mockResolvedValue(undefined);
    mocks.session.mockResolvedValue({ user: { id: "browser-user" } });
    mocks.audit.mockResolvedValue(undefined);
    mocks.webhook.mockResolvedValue(undefined);
    mocks.taskUsage.mockResolvedValue(undefined);
    for (const [fn, label] of [
      [mocks.clientCap, "client-cap"],
      [mocks.projectCap, "project-cap"],
      [mocks.taskCap, "task-cap"],
    ] as const)
      fn.mockImplementation(async () => {
        events.push(label);
      });
    mocks.lookup.mockImplementation(async (org, key, raw) => {
      const entry = cached.get(`${org}:${key}`);
      if (!entry) return { kind: "claimed", claim: { organizationId: org, key, raw } };
      if (entry.raw !== raw) throw new ApiError("Body changed.", 409);
      return { kind: "cached", status: entry.status, body: entry.body };
    });
    mocks.record.mockImplementation(async (claim, mutation, response) => {
      await mutation;
      cached.set(`${claim.organizationId}:${claim.key}`, {
        raw: claim.raw,
        status: response.status,
        body: response.body,
      });
    });
  });
  for (const resource of resources) {
    for (const org of ["a", "b"] as const) {
      for (const invalid of [
        `${resource.parent}-${org === "a" ? "b" : "a"}`,
        `${resource.parent}-${org}-deleted`,
        "missing",
      ]) {
        it(`${resource.name} direct helper denies ${invalid} from org-${org} before quotas`, async () => {
          await expect(resource.call(`org-${org}`, invalid)).rejects.toMatchObject({ status: 404 });
          noBusinessEffects();
        });
        it.each([false, true])(
          `${resource.name} key-${org} denies ${invalid}, idempotency=%s`,
          async (keyed) => {
            const response = await resource.post(
              request(resource.name, resource.payload(invalid), org, keyed ? "attempt" : undefined),
            );
            expect(response.status).toBe(404);
            expect(await response.json()).toEqual({
              error: resource.parent === "client" ? "Client not found." : "Project not found.",
            });
            noBusinessEffects();
            expect(mocks.session).not.toHaveBeenCalled();
            expect(mocks.usage).toHaveBeenCalledWith(`key-${org}`);
          },
        );
      }
      it(`${resource.name} key-${org} creates only inside its own tenant`, async () => {
        const response = await resource.post(
          request(resource.name, resource.payload(`${resource.parent}-${org}`), org, "success"),
        );
        expect(response.status).toBe(201);
        expect(persisted).toHaveLength(1);
        expect(persisted[0]).toMatchObject({
          table: resource.name,
          data: {
            organization_id: `org-${org}`,
            [resource.field === "clientId" ? "client_id" : "project_id"]:
              `${resource.parent}-${org}`,
          },
        });
        expect(resource.cap).toHaveBeenCalledWith(`org-${org}`);
        expect(
          events.indexOf(`read:${resource.parent === "client" ? "clients" : "projects"}`),
        ).toBeLessThan(events.indexOf(resource.name === "projects" ? "project-cap" : "task-cap"));
        expect(mocks.record).toHaveBeenCalledOnce();
        expect(mocks.audit).not.toHaveBeenCalled();
        expect(mocks.webhook).not.toHaveBeenCalled();
      });
    }
    it.each(["missing", "invalid", "cookie-only"])(
      `${resource.name} rejects %s authentication`,
      async (mode) => {
        const req = request(resource.name, resource.payload(`${resource.parent}-a`));
        req.headers.delete("x-api-key");
        if (mode === "invalid") req.headers.set("x-api-key", "bad-key");
        if (mode === "cookie-only") req.headers.set("cookie", "better-auth.session_token=browser");
        expect((await resource.post(req)).status).toBe(401);
        expect(mocks.execute).not.toHaveBeenCalled();
        expect(mocks.session).not.toHaveBeenCalled();
        noBusinessEffects();
      },
    );
    it(`${resource.name} cannot take organization or relationship authority from extra payload fields`, async () => {
      const response = await resource.post(
        request(resource.name, {
          ...resource.payload(`${resource.parent}-a`),
          organizationId: "org-b",
          columnId: "column-b",
          parentTaskId: "parent-b",
          reporterUserId: "member-b",
        }),
      );
      expect(response.status).toBe(201);
      expect(persisted[0].data.organization_id).toBe("org-a");
      if (resource.name === "tasks") {
        expect(persisted[0].data.column_id).toBe("column-a");
        expect(persisted[0].data.parent_task_id).toBeUndefined();
        expect(persisted[0].data.reporter_user_id).toBeNull();
      }
    });
    it(`${resource.name} does not cache invalid work and allows a corrected retry`, async () => {
      expect(
        (
          await resource.post(
            request(resource.name, resource.payload(`${resource.parent}-b`), "a", "retry"),
          )
        ).status,
      ).toBe(404);
      noBusinessEffects();
      expect(
        (
          await resource.post(
            request(resource.name, resource.payload(`${resource.parent}-a`), "a", "retry"),
          )
        ).status,
      ).toBe(201);
      expect(persisted).toHaveLength(1);
      expect(resource.cap).toHaveBeenCalledTimes(1);
      expect(mocks.record).toHaveBeenCalledTimes(1);
    });
    it(`${resource.name} successful replay keeps its tenant and avoids another mutation`, async () => {
      const body = resource.payload(`${resource.parent}-a`);
      const first = await resource.post(request(resource.name, body, "a", "replay"));
      const second = await resource.post(request(resource.name, body, "a", "replay"));
      expect(await second.json()).toEqual(await first.json());
      expect(second.headers.get("idempotency-replayed")).toBe("true");
      expect(persisted).toHaveLength(1);
      expect(resource.cap).toHaveBeenCalledTimes(1);
    });
  }
  it.each(["member-b", "inactive", "invited", "suspended", "deleted-user", "missing", ""])(
    "tasks reject assignee %s without consuming task quota",
    async (assigneeUserId) => {
      const response = await taskPost(
        request(
          "tasks",
          { title: "Task", projectId: "project-a", assigneeUserId },
          "a",
          "assignment",
        ),
      );
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        code: "INVALID_TASK_REFERENCE",
        field: "assigneeUserId",
      });
      noBusinessEffects();
    },
  );
  it("tasks accept an active assignee in their own tenant", async () => {
    expect(
      (
        await taskPost(
          request("tasks", { title: "Task", projectId: "project-a", assigneeUserId: "member-a" }),
        )
      ).status,
    ).toBe(201);
    expect(persisted[0].data.assignee_user_id).toBe("member-a");
  });
  it("tasks can use a null assignee and no board columns", async () => {
    noColumns = true;
    expect(
      (
        await taskPost(
          request("tasks", { title: "Task", projectId: "project-a", assigneeUserId: null }),
        )
      ).status,
    ).toBe(201);
    expect(persisted[0].data.assignee_user_id).toBeNull();
    expect(persisted[0].data.column_id).toBeNull();
  });
  it("lookup failures remain server errors rather than not-found results", async () => {
    mocks.execute.mockRejectedValue(new Error("Database unavailable"));
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(
        (await projectPost(request("projects", { name: "Project", clientId: "client-a" }))).status,
      ).toBe(500);
      noBusinessEffects();
    } finally {
      output.mockRestore();
    }
  });
});
