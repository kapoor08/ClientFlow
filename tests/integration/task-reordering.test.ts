import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { asc, eq, inArray, sql } from "drizzle-orm";
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({
    organizationId: "order-org",
    roleKey: "owner",
  }),
}));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: async () => {} }));
vi.mock("@/server/webhooks/dispatch", () => ({ dispatchWebhookEvent: async () => {} }));
vi.mock("@/server/integrations/broadcasts", () => ({ broadcastTaskActivity: async () => {} }));
vi.mock("@/server/notifications/data", () => ({ dispatchNotification: async () => {} }));
vi.mock("@/server/email/triggers", () => ({
  onTaskAssigned: async () => {},
  onTaskStatusChanged: async () => {},
  onTaskCommentAdded: async () => {},
}));
import { db, setup, reset, cleanup, raw, table } from "./transaction-harness";
import { organizations } from "@/db/schemas/access";
import { clients, projects, tasks, taskBoardColumns } from "@/db/schemas/work";
import { reorderTasksInColumnForUser, listTasksForUser } from "@/server/tasks";
const original = ["a", "b", "c", "d"];
const reorder = (ids: string[], expected = original, column = "column") =>
  reorderTasksInColumnForUser("actor", column, ids, expected);
const state = () => db.select().from(tasks).orderBy(tasks.id);
const order = async () =>
  await db
    .select({ id: tasks.id, position: tasks.position })
    .from(tasks)
    .where(inArray(tasks.id, original))
    .orderBy(asc(tasks.position), asc(tasks.id));
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  await reset();
  await db.batch([
    db.insert(organizations).values([
      { id: "order-org", name: "Order", slug: "order-org" },
      { id: "foreign-org", name: "Foreign", slug: "foreign-org" },
    ]),
    db.insert(clients).values([
      { id: "client", organizationId: "order-org", name: "Client", status: "active" },
      { id: "foreign-client", organizationId: "foreign-org", name: "Foreign", status: "active" },
    ]),
    db.insert(projects).values([
      {
        id: "project",
        organizationId: "order-org",
        clientId: "client",
        name: "Project",
        status: "in_progress",
      },
      {
        id: "archived-project",
        organizationId: "order-org",
        clientId: "client",
        name: "Archived",
        status: "in_progress",
        deletedAt: new Date(),
      },
      {
        id: "foreign-project",
        organizationId: "foreign-org",
        clientId: "foreign-client",
        name: "Foreign",
        status: "in_progress",
      },
    ]),
    db.insert(taskBoardColumns).values([
      { id: "column", organizationId: "order-org", name: "Column" },
      { id: "other-column", organizationId: "order-org", name: "Other" },
      { id: "foreign-column", organizationId: "foreign-org", name: "Foreign" },
    ]),
  ]);
  const base = {
    organizationId: "order-org",
    projectId: "project",
    columnId: "column",
    status: "todo",
    createdAt: new Date("2026-01-01T00:00:00Z"),
  };
  await db
    .insert(tasks)
    .values(original.map((id, position) => ({ ...base, id, title: id, position })));
  await db.insert(tasks).values([
    { ...base, id: "other", title: "Other", columnId: "other-column", position: 0 },
    { ...base, id: "child", title: "Child", parentTaskId: "a", position: 7 },
    { ...base, id: "deleted", title: "Deleted", deletedAt: new Date(), position: 8 },
    { ...base, id: "archived", title: "Archived", projectId: "archived-project", position: 9 },
    {
      ...base,
      id: "foreign",
      title: "Foreign",
      organizationId: "foreign-org",
      projectId: "foreign-project",
      columnId: "foreign-column",
      position: 0,
    },
    // Defense in depth against retained pre-FK cross-tenant project references.
    {
      ...base,
      id: "bad-project",
      title: "Wrong scope",
      projectId: "foreign-project",
      position: 10,
    },
  ]);
});
describe("CF-039 atomic task card ordering", () => {
  it.each(["'[0:1]={a,b}'::text[]", "'{{a,b}}'::text[]"])(
    "rejects nonstandard PostgreSQL array shape %s",
    async (expression) => {
      const before = await state();
      await expect(
        db.execute(
          sql`select clientflow_reorder_tasks('order-org','column',${sql.raw(expression)},ARRAY['a','b']::text[])`,
        ),
      ).rejects.toMatchObject({ cause: { code: "P0001", message: "CF039_INVALID_INPUT" } });
      expect(await state()).toEqual(before);
    },
  );
  it("commits a complete dense order while retaining unrelated fields and rows", async () => {
    const before = await state();
    await reorder(["d", "b", "a", "c"]);
    expect(await order()).toEqual(["d", "b", "a", "c"].map((id, position) => ({ id, position })));
    const after = await state();
    for (const old of before) {
      const next = after.find((t) => t.id === old.id)!;
      if (original.includes(old.id))
        expect({ ...next, position: old.position, updatedAt: old.updatedAt }).toEqual(old);
      else expect(next).toEqual(old);
    }
  });
  it("permutes filtered/paginated slots without dropping or moving hidden members", async () => {
    await reorder(["c", "a"], ["a", "c"]);
    expect(await order()).toEqual(["c", "b", "a", "d"].map((id, position) => ({ id, position })));
  });
  it("serializes simultaneous drags from one baseline into one success and a clear conflict", async () => {
    const choices = [
      ["b", "c", "d", "a"],
      ["d", "a", "b", "c"],
    ];
    const results = await Promise.allSettled(choices.map((ids) => reorder(ids)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const loser = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(loser.reason).toMatchObject({ status: 409, code: "TASK_ORDER_CONFLICT" });
    const winner = results.findIndex((r) => r.status === "fulfilled");
    expect(await order()).toEqual(choices[winner].map((id, position) => ({ id, position })));
  });
  it("rolls every position and timestamp back when a row rejects the new order", async () => {
    const before = await state();
    await raw(
      `alter table ${table("tasks")} add constraint cf024_reject check(id<>'c' or position=2) not valid`,
    );
    await expect(reorder(["d", "c", "b", "a"])).rejects.toMatchObject({
      cause: { code: "23514", constraint: "cf024_reject" },
    });
    expect(await state()).toEqual(before);
  });
  it.each(["missing", "other", "child", "deleted", "archived", "foreign", "bad-project"])(
    "rejects %s in the entire request instead of partially applying it",
    async (id) => {
      const before = await state();
      await expect(reorder([id, "a"], ["a", id])).rejects.toMatchObject({
        status: 409,
        code: "TASK_ORDER_CONFLICT",
      });
      expect(await state()).toEqual(before);
    },
  );
  it.each(["missing-column", "foreign-column"])("rejects unavailable column %s", async (column) => {
    const before = await state();
    await expect(reorder(["b", "a"], ["a", "b"], column)).rejects.toMatchObject({
      status: 422,
      field: "columnId",
    });
    expect(await state()).toEqual(before);
  });
  it("rejects a stale relative order without changing any row", async () => {
    const before = await state();
    await expect(reorder(["a", "b"], ["b", "a"])).rejects.toMatchObject({ status: 409 });
    expect(await state()).toEqual(before);
  });
  it("uses deterministic legacy ties/nulls shared by the default list response", async () => {
    await db.update(tasks).set({ position: null }).where(eq(tasks.id, "a"));
    await db
      .update(tasks)
      .set({ position: 0 })
      .where(inArray(tasks.id, ["b", "c"]));
    await db.update(tasks).set({ position: -2 }).where(eq(tasks.id, "d"));
    const expected = ["d", "b", "c", "a"];
    const list = await listTasksForUser("actor", { pageSize: 100 });
    expect(list?.tasks.filter((t) => original.includes(t.id)).map((t) => t.id)).toEqual(expected);
    await reorder(["a", "c", "b", "d"], expected);
    expect(await order()).toEqual(["a", "c", "b", "d"].map((id, position) => ({ id, position })));
  });
  it.each([
    { ids: [], expected: [] },
    { ids: ["a", "a"], expected: ["a", "a"] },
    { ids: ["a", "b"], expected: ["a", "a"] },
    { ids: ["a"], expected: ["b"] },
  ])("revalidates malformed direct SQL input %j inside the database", async ({ ids, expected }) => {
    const before = await state();
    await expect(
      db.execute(sql`select clientflow_reorder_tasks('order-org','column',
      ARRAY(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)),
      ARRAY(select jsonb_array_elements_text(${JSON.stringify(expected)}::jsonb)))`),
    ).rejects.toMatchObject({ cause: { code: "P0001", message: "CF039_INVALID_INPUT" } });
    expect(await state()).toEqual(before);
  });
});
