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
import { commitTenantMutation } from "@/server/outbox/commit";
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  context: vi.fn(),
  session: vi.fn(),
  audit: vi.fn(),
  broadcast: vi.fn(),
  notify: vi.fn(),
  webhook: vi.fn(),
  quota: vi.fn(),
}));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return { db: drizzle((sql, params, method) => mocks.execute(sql, params, method)) };
});
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.session }));
vi.mock("@/server/security/ip-allowlist", () => ({
  assertIpAllowedForOrg: vi.fn(),
  assertIpAllowedForUser: vi.fn(),
  IpAllowlistError: class extends Error {},
}));
vi.mock("@/server/auth/api-key-auth", () => ({ validateApiKey: vi.fn() }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: mocks.audit }));
vi.mock("@/server/integrations/broadcasts", () => ({ broadcastTaskActivity: mocks.broadcast }));
vi.mock("@/server/notifications/data", () => ({ dispatchNotification: mocks.notify }));
vi.mock("@/server/webhooks/dispatch", () => ({ dispatchWebhookEvent: mocks.webhook }));
vi.mock("@/server/email/triggers", () => ({
  onTaskAssigned: vi.fn(),
  onTaskStatusChanged: vi.fn(),
}));
vi.mock("@/server/subscription/plan-enforcement", () => ({
  enforceTaskCreationLimit: mocks.quota,
  PlanLimitError: class extends Error {},
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
import { moveTaskColumnForUser } from "@/server/tasks";
import { TaskReferenceError } from "@/server/tasks/errors";
import { PATCH } from "@/app/api/tasks/[id]/move/route";
type TaskRow = {
  id: string;
  org: string;
  projectId: string;
  columnId: string | null;
  status: string;
  completedAt: string | null;
  position: number;
  deleted?: boolean;
  activeProject?: boolean;
};
type Column = { id: string; org: string; name: string; type: string | null };
let tasks: TaskRow[];
let columns: Column[];
let role: string | null;
let overrides: Record<string, unknown> | null;
let race: boolean;
const taskAudits: unknown[][] = [];
const updates: string[] = [];
function equality(sql: string, params: unknown[], table: string, column: string) {
  const match = sql.match(new RegExp(`"${table}"\\."${column}" = \\$(\\d+)`));
  expect(match, `Missing ${table}.${column} predicate`).not.toBeNull();
  return params[Number(match![1]) - 1];
}
function execute(sql: string, params: unknown[]) {
  if (sql.startsWith("select") && sql.includes('from "tasks"')) {
    const id = equality(sql, params, "tasks", "id"),
      org = equality(sql, params, "tasks", "organization_id");
    expect(sql).toContain('"tasks"."deleted_at" is null');
    expect(sql).toContain("task_access_project.deleted_at is null");
    const task = tasks.find(
      (row) => row.id === id && row.org === org && !row.deleted && row.activeProject !== false,
    );
    if (!task) return { rows: [] };
    const column = columns.find((col) => col.id === task.columnId && col.org === org);
    return {
      rows: [
        [
          task.id,
          "Task",
          `CF-${task.id}`,
          task.projectId,
          null,
          "medium",
          task.status,
          null,
          task.columnId,
          column?.name ?? null,
        ],
      ],
    };
  }
  if (sql.startsWith("select") && sql.includes('from "task_board_columns"')) {
    const id = equality(sql, params, "task_board_columns", "id"),
      org = equality(sql, params, "task_board_columns", "organization_id");
    const column = columns.find((col) => col.id === id && col.org === org);
    return { rows: column ? [[column.name, column.type]] : [] };
  }
  if (sql.startsWith('update "tasks"')) {
    updates.push(sql);
    const id = equality(sql, params, "tasks", "id"),
      org = equality(sql, params, "tasks", "organization_id");
    expect(sql).toContain('"tasks"."deleted_at" is null');
    expect(sql).toContain("task_access_project.organization_id");
    const task = tasks.find(
      (row) => row.id === id && row.org === org && !row.deleted && row.activeProject !== false,
    );
    if (!task || race) return { rows: [] };
    const set = sql.match(/ set (.*?) where /s)![1];
    for (const assignment of set.split(",")) {
      const match = assignment.trim().match(/^"(\w+)" = \$(\d+)/);
      if (!match) throw new Error("Unexpected update assignment");
      expect(["column_id", "status", "completed_at", "updated_at"]).toContain(match[1]);
      const value = params[Number(match[2]) - 1];
      if (match[1] === "column_id") task.columnId = value as string | null;
      if (match[1] === "status") task.status = value as string;
      if (match[1] === "completed_at") task.completedAt = value as string | null;
    }
    return { rows: [[task.id]] };
  }
  if (sql.startsWith('insert into "task_audit_logs"')) {
    taskAudits.push(params);
    return { rows: [] };
  }
  throw new Error(`Unexpected query: ${sql}`);
}
function request(body: unknown) {
  return new NextRequest("http://localhost/api/tasks/task-a/move", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
function move(body: unknown, id = "task-a") {
  return PATCH(request(body), { params: Promise.resolve({ id }) });
}
function noEffects() {
  expect(updates).toHaveLength(0);
  expect(taskAudits).toHaveLength(0);
  expect(mocks.audit).not.toHaveBeenCalled();
  expect(mocks.broadcast).not.toHaveBeenCalled();
  expect(mocks.notify).not.toHaveBeenCalled();
  expect(mocks.webhook).not.toHaveBeenCalled();
  expect(mocks.quota).not.toHaveBeenCalled();
}
describe("CF-015 task moves retain tenant and board integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updates.length = 0;
    taskAudits.length = 0;
    role = "member";
    overrides = null;
    race = false;
    tasks = [
      {
        id: "task-a",
        org: "org-a",
        projectId: "project-a",
        columnId: "column-a",
        status: "todo",
        completedAt: null,
        position: 7,
      },
      {
        id: "task-b",
        org: "org-b",
        projectId: "project-b",
        columnId: "column-b",
        status: "done",
        completedAt: "2026-01-01T00:00:00.000Z",
        position: 3,
      },
    ];
    columns = [
      { id: "column-a", org: "org-a", name: "To do", type: "todo" },
      { id: "column-a-progress", org: "org-a", name: "In progress", type: "in_progress" },
      { id: "column-a-qa", org: "org-a", name: "QA", type: "testing_qa" },
      { id: "column-a-done", org: "org-a", name: "Completed", type: "completed" },
      { id: "column-a-custom", org: "org-a", name: "Custom", type: null },
      { id: "column-a-unknown", org: "org-a", name: "Future", type: "custom_type" },
      { id: "column-b", org: "org-b", name: "Private B configuration", type: "completed" },
    ];
    mocks.context.mockImplementation(async () => ({
      organizationId: "org-a",
      roleKey: role,
      rolePermissionsConfig: null,
      memberPermissionOverrides: overrides,
    }));
    mocks.session.mockResolvedValue({ user: { id: "actor-a" } });
    mocks.execute.mockImplementation(execute);
    mocks.audit.mockResolvedValue(undefined);
    mocks.broadcast.mockResolvedValue(undefined);
  });
  it.each(["column-b", "missing"])(
    "service rejects unavailable target %s before writes/status changes",
    async (columnId) => {
      const before = structuredClone(tasks);
      await expect(moveTaskColumnForUser("actor-a", "task-a", columnId)).rejects.toBeInstanceOf(
        TaskReferenceError,
      );
      expect(tasks).toEqual(before);
      noEffects();
    },
  );
  it.each(["column-b", "missing"])(
    "direct API returns the same 422 for unavailable target %s",
    async (columnId) => {
      const before = structuredClone(tasks);
      const response = await move({ columnId });
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({
        error: "Column is unavailable in this workspace.",
        code: "INVALID_TASK_REFERENCE",
        field: "columnId",
      });
      expect(tasks).toEqual(before);
      noEffects();
    },
  );
  it.each([
    {},
    null,
    [],
    { columnId: false },
    { columnId: 0 },
    { columnId: {} },
    { columnId: [] },
    { columnId: "" },
    { columnId: "   " },
  ])("malformed API payload %j cannot implicitly clear the column", async (body) => {
    const before = structuredClone(tasks);
    expect((await move(body)).status).toBe(422);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(tasks).toEqual(before);
    noEffects();
  });
  it("malformed JSON returns 400 without clearing anything", async () => {
    const response = await PATCH(
      new Request("http://localhost/api/tasks/task-a/move", { method: "PATCH", body: "{" }),
      { params: Promise.resolve({ id: "task-a" }) },
    );
    expect(response.status).toBe(400);
    expect(tasks[0].columnId).toBe("column-a");
    noEffects();
  });
  it.each([undefined, false, 0, "", "   "])(
    "direct service input %j also fails closed",
    async (value) => {
      await expect(
        moveTaskColumnForUser("actor-a", "task-a", value as string | null),
      ).rejects.toBeInstanceOf(TaskReferenceError);
      expect(mocks.execute).not.toHaveBeenCalled();
      noEffects();
    },
  );
  it.each(["column-a", "column-a-progress", "column-a-qa", "column-a-done"])(
    "valid own column %s derives only its own status",
    async (columnId) => {
      const foreign = structuredClone(tasks[1]);
      const status = {
        "column-a": "todo",
        "column-a-progress": "in_progress",
        "column-a-qa": "review",
        "column-a-done": "done",
      }[columnId];
      expect((await move({ columnId })).status).toBe(200);
      expect(tasks[0].columnId).toBe(columnId);
      expect(tasks[0].status).toBe(status);
      expect(tasks[0].position).toBe(7);
      expect(tasks[1]).toEqual(foreign);
      if (status === "done")
        expect(Number.isNaN(new Date(tasks[0].completedAt!).getTime())).toBe(false);
      else expect(tasks[0].completedAt).toBeNull();
      expect(updates).toHaveLength(1);
      expect(taskAudits).toHaveLength(0);
    },
  );
  it("moving out of a completed column clears completion", async () => {
    tasks[0].columnId = "column-a-done";
    tasks[0].status = "done";
    tasks[0].completedAt = "2026-01-01T00:00:00.000Z";
    expect((await move({ columnId: "column-a-progress" })).status).toBe(200);
    expect(tasks[0]).toMatchObject({
      columnId: "column-a-progress",
      status: "in_progress",
      completedAt: null,
    });
  });
  it.each(["column-a-custom", "column-a-unknown", null])(
    "custom/unassigned target %s preserves status and completion",
    async (columnId) => {
      tasks[0].status = "done";
      tasks[0].completedAt = "2026-01-01T00:00:00.000Z";
      expect((await move({ columnId })).status).toBe(200);
      expect(tasks[0]).toMatchObject({
        columnId,
        status: "done",
        completedAt: "2026-01-01T00:00:00.000Z",
        position: 7,
      });
    },
  );
  it.each(["task-b", "missing"])(
    "API cannot move unavailable source %s or emit activity",
    async (id) => {
      const before = structuredClone(tasks);
      const response = await move({ columnId: "column-a-done" }, id);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "TASK_NOT_FOUND" });
      expect(tasks).toEqual(before);
      noEffects();
    },
  );
  it.each(["deleted", "inactive-project"])("source %s is inaccessible", async (kind) => {
    if (kind === "deleted") tasks[0].deleted = true;
    else tasks[0].activeProject = false;
    expect((await move({ columnId: "column-a-progress" })).status).toBe(404);
    noEffects();
  });
  it.each(["client", "unknown", null])("role %s cannot move a workspace task", async (value) => {
    role = value;
    overrides = { tasks: { visible: true, canEdit: true }, projects: { visible: true } };
    expect((await move({ columnId: "column-a-progress" })).status).toBe(403);
    expect(mocks.execute).not.toHaveBeenCalled();
    noEffects();
  });
  it.each([
    { tasks: { canEdit: false } },
    { tasks: { visible: false } },
    { projects: { visible: false } },
  ])("personal denial %j is enforced before SQL", async (value) => {
    overrides = value;
    expect((await move({ columnId: "column-a-progress" })).status).toBe(403);
    expect(mocks.execute).not.toHaveBeenCalled();
    noEffects();
  });
  it("an unauthenticated API call cannot move tasks", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await move({ columnId: "column-a-progress" })).status).toBe(401);
    noEffects();
  });
  it("an update that affects no accessible row returns 404 without false audit/activity", async () => {
    race = true;
    const before = structuredClone(tasks);
    expect((await move({ columnId: "column-a-done" })).status).toBe(404);
    expect(tasks).toEqual(before);
    expect(updates).toHaveLength(1);
    expect(taskAudits).toHaveLength(0);
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });
  it("successful activity is scoped to the authorized task and tenant", async () => {
    expect(
      (
        await move({
          columnId: "column-a-progress",
          organizationId: "org-b",
          taskId: "task-b",
          position: 999,
        })
      ).status,
    ).toBe(200);
    expect(tasks[0]).toMatchObject({ columnId: "column-a-progress", position: 7 });
    expect(tasks[1].columnId).toBe("column-b");
    expect(commitTenantMutation).toHaveBeenCalledWith("org-a", "actor-a", expect.anything());
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });
});
