import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
const effects = vi.hoisted(() => ({
  push: vi.fn(),
  assigned: vi.fn(),
  status: vi.fn(),
  comment: vi.fn(),
}));
vi.mock("@/server/notifications/data", () => ({ dispatchNotification: effects.push }));
vi.mock("@/server/email/triggers", () => ({
  onTaskAssigned: effects.assigned,
  onTaskStatusChanged: effects.status,
  onTaskCommentAdded: effects.comment,
  onTaskMentioned: async () => {},
}));
vi.mock("@/server/webhooks/dispatch", () => ({ dispatchWebhookEvent: async () => {} }));
vi.mock("@/server/integrations/broadcasts", () => ({ broadcastTaskActivity: async () => {} }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: async () => {} }));
vi.mock("@/server/subscription/plan-enforcement", () => ({
  enforceTaskCreationLimit: async () => {},
  enforceCommentLimit: async () => {},
}));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({ organizationId: "org", roleKey: "owner" }),
}));
import {
  db,
  setup,
  reset,
  cleanup,
  raw,
  table,
  enableAssignmentLegacyFixture,
  assignmentBackfill,
  assignmentInvariantPreflight,
} from "./transaction-harness";
import { organizations, organizationMemberships, roles } from "@/db/schemas/access";
import { user } from "@/db/auth-schema";
import { plans, subscriptions, organizationCurrentSubscriptions } from "@/db/schemas/billing";
import { clients, projects, tasks, taskAssignees, taskAuditLogs } from "@/db/schemas/work";
import { updateTaskAssigneesForUser } from "@/server/task-assignees";
import { createTaskForUser, updateTaskForUser, listTasksForUser } from "@/server/tasks";
import { getTaskDetailForUser } from "@/server/task-detail";
import { createTaskComment } from "@/server/task-comments";
import { taskFormSchema } from "@/schemas/tasks";
import { createTaskV1 } from "@/server/api/v1-mutations";
import { domainEvents, domainDeliveries } from "@/db/schemas/domain-events";
const queued = async (eventType: string, kind = "email") =>
  (
    await db
      .select({ id: domainDeliveries.destinationId })
      .from(domainDeliveries)
      .innerJoin(domainEvents, eq(domainEvents.id, domainDeliveries.eventId))
      .where(and(eq(domainEvents.eventType, eventType), eq(domainDeliveries.kind, kind)))
  )
    .map((r) => r.id)
    .sort();
const clearEvents = () => db.delete(domainEvents);
const replace = (ids: string[]) => updateTaskAssigneesForUser("a", "task", ids);
enableAssignmentLegacyFixture();
const direct = (ids: unknown, org = "org", task = "task") =>
  db.execute(sql`
  select clientflow_replace_task_assignees(${org},${task},'a',
    ARRAY(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)))`);
const state = async () => ({
  assignees: await db.select().from(taskAssignees).orderBy(taskAssignees.userId),
  task: (await db.select().from(tasks))[0],
  audit: await db.select().from(taskAuditLogs).where(eq(taskAuditLogs.action, "assignees.changed")),
});
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  vi.restoreAllMocks();
  for (const mock of Object.values(effects)) mock.mockReset().mockResolvedValue(undefined);
  await reset();
  await db.batch([
    db.insert(organizations).values([
      { id: "org", name: "Org", slug: "org" },
      { id: "foreign", name: "Other", slug: "foreign" },
    ]),
    db.insert(user).values(
      ["a", "b", "c", "outsider", "inactive", "suspended", "deleted"].map((id) => ({
        id,
        name: id.toUpperCase(),
        email: `${id}@assignees.invalid`,
        isSuspended: id === "suspended",
        deletedAt: id === "deleted" ? new Date() : null,
      })),
    ),
    db.insert(roles).values({ id: "role", scope: "organization", key: "member", name: "Member" }),
    db.insert(plans).values({ id: "pro", code: "professional", name: "Pro" }),
    db
      .insert(subscriptions)
      .values({ id: "sub", organizationId: "org", planId: "pro", status: "active" }),
    db
      .insert(organizationCurrentSubscriptions)
      .values({ id: "current", organizationId: "org", subscriptionId: "sub" }),
  ]);
  await db.insert(organizationMemberships).values(
    ["a", "b", "c", "outsider", "inactive", "suspended", "deleted"].map((id) => ({
      id,
      organizationId: id === "outsider" ? "foreign" : "org",
      userId: id,
      roleId: "role",
      status: id === "inactive" ? "suspended" : "active",
    })),
  );
  await db
    .insert(clients)
    .values({ id: "client", organizationId: "org", name: "Client", status: "active" });
  await db.insert(projects).values({
    id: "project",
    organizationId: "org",
    clientId: "client",
    name: "Project",
    status: "in_progress",
  });
  await db.insert(tasks).values({
    id: "task",
    organizationId: "org",
    projectId: "project",
    title: "Task",
    status: "todo",
    assigneeUserId: "a",
  });
  await clearEvents();
  await db.delete(taskAuditLogs);
});
describe("CF-036 atomic assignee replacement", () => {
  it("deduplicates, preserves requested primary, and audits the persisted predecessor", async () => {
    await replace(["c", "b", "c"]);
    const result = await state();
    expect(result.assignees.map((a) => a.userId)).toEqual(["b", "c"]);
    expect(result.task.assigneeUserId).toBe("c");
    expect(result.audit).toMatchObject([
      {
        action: "assignees.changed",
        actorUserId: "a",
        oldValues: { names: ["A"] },
        newValues: { names: ["C", "B"] },
      },
    ]);
  });
  it("explicitly clears the set and primary together", async () => {
    await replace([]);
    expect(await state()).toMatchObject({
      assignees: [],
      task: { assigneeUserId: null },
      audit: [{ newValues: { names: [] } }],
    });
  });
  it.each(["outsider", "inactive", "suspended", "deleted", "missing"])(
    "rejects %s without losing existing state",
    async (id) => {
      const before = await state();
      await expect(replace(["b", id])).rejects.toMatchObject({ status: 422 });
      expect(await state()).toEqual(before);
      // Also prove validation in the database, independently of service preflight.
      await expect(direct(["b", id])).rejects.toMatchObject({
        cause: { code: "P0001", message: "CF036_INVALID_ASSIGNEES" },
      });
      expect(await state()).toEqual(before);
    },
  );
  it.each(["task_assignees", "task_audit_logs", "tasks"])(
    "rolls back all writes when %s fails",
    async (name) => {
      const before = await state();
      await raw(`alter table ${table(name)} add constraint cf024_reject check (false) not valid`);
      await expect(replace(["b", "c"])).rejects.toMatchObject({
        code: "23514",
        constraint: "cf024_reject",
      });
      expect(await state()).toEqual(before);
    },
  );
  it.each(["foreign", "missing"])("does not mutate tasks through organization %s", async (org) => {
    const before = await state();
    await expect(direct(["b"], org)).rejects.toMatchObject({
      cause: { code: "P0001", message: "CF036_TASK_NOT_FOUND" },
    });
    expect(await state()).toEqual(before);
  });
  it.each(["tasks", "projects"])("rejects an archived %s row at execution time", async (name) => {
    await raw(`update ${table(name)} set deleted_at=now()`);
    const before = await state();
    await expect(direct(["b"])).rejects.toMatchObject({
      cause: { code: "P0001", message: "CF036_TASK_NOT_FOUND" },
    });
    expect(await state()).toEqual(before);
  });
  it("rechecks membership after the JavaScript preflight", async () => {
    const batch = db.batch.bind(db);
    vi.spyOn(db, "batch").mockImplementationOnce(async (queries) => {
      await db
        .update(organizationMemberships)
        .set({ status: "suspended" })
        .where(eq(organizationMemberships.userId, "b"));
      return batch(queries);
    });
    const before = await state();
    await expect(replace(["b"])).rejects.toMatchObject({ status: 422, field: "assigneeUserId" });
    expect(await state()).toEqual(before);
  });
  it("serializes overlapping replacements into complete sets and a correct audit chain", async () => {
    await Promise.all([replace(["b", "c"]), replace(["c"]), replace([]), replace(["b"])]);
    const result = await state();
    expect(result.audit).toHaveLength(4);
    // Follow the chain by its unique old/new sets, without relying on request order.
    let names = ["A"];
    const remaining = [...result.audit];
    while (remaining.length) {
      const index = remaining.findIndex(
        (a) =>
          JSON.stringify((a.oldValues as { names: string[] }).names.slice().sort()) ===
          JSON.stringify([...names].sort()),
      );
      expect(index).toBeGreaterThanOrEqual(0);
      names = (remaining.splice(index, 1)[0].newValues as { names: string[] }).names;
    }
    expect(result.assignees.map((a) => a.userId.toUpperCase())).toEqual([...names].sort());
    expect(result.task.assigneeUserId?.toUpperCase() ?? null).toBe(names[0] ?? null);
  });
});

const form = (extra: Record<string, unknown> = {}) =>
  taskFormSchema.parse({ projectId: "project", title: "Task", ...extra });
describe("CF-037 unified task ownership", () => {
  it("rejects foreign historical membership during migration preflight without discarding rows", async () => {
    await raw(
      `alter table ${table("task_assignees")} disable trigger clientflow_task_assignee_admission`,
    );
    await raw(
      `alter table ${table("task_assignees")} disable trigger clientflow_assignee_assignment_check`,
    );
    try {
      await db
        .insert(taskAssignees)
        .values({ id: "legacy-foreign", taskId: "task", userId: "outsider" });
      const before = await state();
      await expect(assignmentInvariantPreflight()).rejects.toMatchObject({
        code: "P0001",
        message: "CF037_LEGACY_ASSIGNMENTS_REQUIRE_REVIEW",
      });
      expect(await state()).toEqual(before);
      await db.delete(taskAssignees).where(eq(taskAssignees.id, "legacy-foreign"));
    } finally {
      await raw(
        `alter table ${table("task_assignees")} enable trigger clientflow_task_assignee_admission`,
      );
      await raw(
        `alter table ${table("task_assignees")} enable trigger clientflow_assignee_assignment_check`,
      );
    }
  });
  it("backfills primary-only, join-only and disagreeing historical sets without losing inactive members", () => {
    expect(assignmentBackfill).toEqual([
      { id: "legacy-join", primary_id: "legacy-b", ids: ["legacy-b"] },
      { id: "legacy-primary", primary_id: "legacy-a", ids: ["legacy-a"] },
      { id: "legacy-union", primary_id: "legacy-a", ids: ["legacy-a", "legacy-b"] },
    ]);
  });
  it.each([{ ids: [] }, { ids: ["b"] }, { ids: ["c", "b", "c"] }])(
    "creates and reads the same assignment model for %j",
    async ({ ids }) => {
      const { taskId } = await createTaskForUser("a", form({ assigneeUserIds: ids }));
      const detail = await getTaskDetailForUser("a", taskId);
      expect(detail?.assigneeUserId).toBe(ids[0] ?? null);
      expect(detail?.assignees.map((a) => a.userId)).toEqual([...new Set(ids)]);
      const list = await listTasksForUser("a");
      expect(list?.tasks.find((t) => t.id === taskId)?.assignees).toEqual(detail?.assignees);
      expect(await queued("task.assigned")).toEqual([...new Set(ids)].sort());
    },
  );
  it("synchronizes a legacy singleton create automatically", async () => {
    const { taskId } = await createTaskForUser("a", form({ assigneeUserId: "b" }));
    expect((await getTaskDetailForUser("a", taskId))?.assignees).toEqual([
      { userId: "b", name: "B" },
    ]);
  });
  it("synchronizes v1 API creation through the same database invariant", async () => {
    const { taskId } = await createTaskV1("org", {
      title: "API-created",
      projectId: "project",
      assigneeUserId: "b",
    });
    expect(await getTaskDetailForUser("a", taskId)).toMatchObject({
      assigneeUserId: "b",
      assignees: [{ userId: "b", name: "B" }],
    });
  });
  it("omitted assignment fields preserve the full set during ordinary edits", async () => {
    await replace(["b", "c"]);
    await clearEvents();
    await updateTaskForUser("a", "task", form({ title: "Renamed" }));
    const detail = await getTaskDetailForUser("a", "task");
    expect(detail).toMatchObject({ title: "Renamed", assigneeUserId: "b" });
    expect(detail?.assignees.map((a) => a.userId)).toEqual(["b", "c"]);
    expect(await queued("task.assigned")).toEqual([]);
  });
  it("promotes a primary while retaining secondary members", async () => {
    await replace(["b", "c"]);
    await clearEvents();
    await updateTaskForUser("a", "task", form({ assigneeUserId: "c" }));
    expect((await getTaskDetailForUser("a", "task"))?.assignees.map((a) => a.userId)).toEqual([
      "c",
      "b",
    ]);
    expect(await queued("task.assigned")).toEqual([]);
  });
  it("adds a new primary without dropping existing members", async () => {
    await replace(["b"]);
    await clearEvents();
    await updateTaskForUser("a", "task", form({ assigneeUserId: "c" }));
    expect((await getTaskDetailForUser("a", "task"))?.assignees.map((a) => a.userId)).toEqual([
      "c",
      "b",
    ]);
    expect(await queued("task.assigned")).toEqual(["c"]);
  });
  it("explicit null primary clears the complete set", async () => {
    await replace(["b", "c"]);
    await updateTaskForUser("a", "task", form({ assigneeUserId: null }));
    expect(await getTaskDetailForUser("a", "task")).toMatchObject({
      assigneeUserId: null,
      assignees: [],
    });
  });
  it("commits task fields and complete assignee replacement together", async () => {
    await updateTaskForUser("a", "task", form({ title: "Together", assigneeUserIds: ["c", "b"] }));
    expect(await getTaskDetailForUser("a", "task")).toMatchObject({
      title: "Together",
      assigneeUserId: "c",
      assignees: [{ userId: "c" }, { userId: "b" }],
    });
  });
  it("rolls back task fields when the assignment audit fails", async () => {
    const before = await state();
    await raw(
      `alter table ${table("task_audit_logs")} add constraint cf024_reject check (false) not valid`,
    );
    await expect(
      updateTaskForUser("a", "task", form({ title: "Never saved", assigneeUserIds: ["b", "c"] })),
    ).rejects.toMatchObject({ code: "23514", constraint: "cf024_reject" });
    expect(await state()).toEqual(before);
    expect(effects.push).not.toHaveBeenCalled();
  });
  it("rolls back a legacy task create when assignment insertion fails", async () => {
    const before = await state();
    await raw(
      `alter table ${table("task_assignees")} add constraint cf024_reject check (false) not valid`,
    );
    await expect(createTaskForUser("a", form({ assigneeUserId: "b" }))).rejects.toMatchObject({
      code: "23514",
    });
    expect(await state()).toEqual(before);
    expect(effects.push).not.toHaveBeenCalled();
  });
  it("filters by any secondary assignee before counting/pagination", async () => {
    await replace(["b", "c"]);
    expect(
      (await listTasksForUser("a", { assigneeUserIds: ["c"], pageSize: 1 }))?.pagination.total,
    ).toBe(1);
    expect((await listTasksForUser("a", { assigneeUserIds: ["outsider"] }))?.tasks).toEqual([]);
  });
  it("notifies only newly added members, excludes the actor and does not notify removals/reordering", async () => {
    await replace(["b", "c", "a"]);
    expect(await queued("task.assigned")).toEqual(["b", "c"]);
    expect(await queued("task.assigned", "notification")).toEqual(["b", "c"]);
    effects.push.mockClear();
    await clearEvents();
    await replace(["c", "b"]);
    await replace(["c"]);
    await replace([]);
    expect(effects.push).not.toHaveBeenCalled();
    expect(await queued("task.assigned")).toEqual([]);
  });
  it("status and comment notifications target every active assignee", async () => {
    await replace(["b", "c", "a"]);
    effects.push.mockClear();
    await updateTaskForUser("a", "task", form({ status: "in_progress" }));
    expect(await queued("task.updated")).toEqual(["b", "c"]);
    await createTaskComment("a", "task", "<p>Update</p>");
    expect(await queued("task.comment_added")).toEqual(["b", "c"]);
    expect(await queued("task.updated", "notification")).toEqual(["b", "c"]);
    expect(await queued("task.comment_added", "notification")).toEqual(["b", "c"]);
    for (const effect of Object.values(effects)) expect(effect).not.toHaveBeenCalled();
  });
  it("retains historical membership but excludes subsequently inactive members from delivery", async () => {
    await replace(["b", "c"]);
    await db
      .update(organizationMemberships)
      .set({ status: "suspended" })
      .where(eq(organizationMemberships.userId, "b"));
    await updateTaskForUser("a", "task", form({ status: "in_progress" }));
    expect(await queued("task.updated")).toEqual(["c"]);
    expect((await getTaskDetailForUser("a", "task"))?.assignees).toHaveLength(2);
  });
  it("rejects direct deletion of a primary membership instead of committing drift", async () => {
    const before = await state();
    await expect(
      db.delete(taskAssignees).where(eq(taskAssignees.taskId, "task")),
    ).rejects.toMatchObject({ cause: { code: "P0001", message: "CF037_ASSIGNMENT_INVARIANT" } });
    expect(await state()).toEqual(before);
  });
  it("rejects direct foreign-tenant additions", async () => {
    const before = await state();
    await expect(
      db.insert(taskAssignees).values({ id: "bad", taskId: "task", userId: "outsider" }),
    ).rejects.toMatchObject({ cause: { code: "P0001", message: "CF036_INVALID_ASSIGNEES" } });
    expect(await state()).toEqual(before);
  });
  it("raw compatibility writes synchronize their primary membership", async () => {
    await db.update(tasks).set({ assigneeUserId: "b" }).where(eq(tasks.id, "task"));
    expect((await state()).assignees.map((a) => a.userId)).toEqual(["a", "b"]);
    await db.update(tasks).set({ assigneeUserId: null }).where(eq(tasks.id, "task"));
    expect((await state()).assignees).toEqual([]);
  });
  it("rejects conflicting single and complete-set inputs before mutation", async () => {
    const before = await state();
    await expect(
      updateTaskForUser("a", "task", form({ assigneeUserId: "a", assigneeUserIds: ["b"] })),
    ).rejects.toMatchObject({ status: 422 });
    expect(await state()).toEqual(before);
  });
});
