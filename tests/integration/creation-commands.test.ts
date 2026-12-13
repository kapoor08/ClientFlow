import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({ organizationId: "org", roleKey: "owner" }),
}));
import { db, setup, reset, cleanup, raw, table } from "./transaction-harness";
import { user } from "@/db/auth-schema";
import { organizations, organizationMemberships, roles } from "@/db/schemas/access";
import {
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
  usageCounters,
} from "@/db/schemas/billing";
import { clients, projects, tasks, taskBoardColumns, taskAssignees } from "@/db/schemas/work";
import { domainEvents } from "@/db/schemas/domain-events";
import { createClientForUser } from "@/server/clients";
import { createProjectForUser } from "@/server/projects";
import { createTaskForUser } from "@/server/tasks";
import { createClientV1, createProjectV1, createTaskV1 } from "@/server/api/v1-mutations";
import { createClientCommand, createTaskCommand } from "@/server/commands/create";
import { issueCommandActor, type CommandActor } from "@/server/commands/actor";
import { getDefaultProjectFormValues } from "@/schemas/projects";
import { taskFormSchema } from "@/schemas/tasks";

beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  await reset();
  await db.batch([
    db.insert(organizations).values([
      { id: "org", name: "Org", slug: "org" },
      { id: "foreign", name: "Foreign", slug: "foreign" },
    ]),
    db
      .insert(user)
      .values(
        ["a", "b", "outsider"].map((id) => ({ id, name: id, email: `${id}@commands.invalid` })),
      ),
    db.insert(roles).values({ id: "role", key: "owner", name: "Owner", scope: "organization" }),
    db.insert(plans).values({ id: "pro", code: "professional", name: "Pro" }),
    db
      .insert(subscriptions)
      .values({ id: "sub", organizationId: "org", planId: "pro", status: "active" }),
    db
      .insert(organizationCurrentSubscriptions)
      .values({ id: "current", organizationId: "org", subscriptionId: "sub" }),
    db.insert(organizationMemberships).values(
      ["a", "b", "outsider"].map((id) => ({
        id,
        userId: id,
        organizationId: id === "outsider" ? "foreign" : "org",
        roleId: "role",
        status: "active",
      })),
    ),
    db.insert(clients).values([
      { id: "client", organizationId: "org", name: "Client", status: "active" },
      { id: "foreign-client", organizationId: "foreign", name: "Foreign", status: "active" },
      {
        id: "deleted-client",
        organizationId: "org",
        name: "Deleted",
        status: "active",
        deletedAt: new Date(),
      },
    ]),
    db.insert(projects).values({
      id: "project",
      organizationId: "org",
      clientId: "client",
      name: "Project",
      status: "planning",
    }),
    db
      .insert(taskBoardColumns)
      .values({ id: "first", organizationId: "org", name: "Todo", position: 0 }),
  ]);
  await db.delete(domainEvents);
});
const snapshot = async () => ({
  tasks: await db.select().from(tasks),
  events: await db.select().from(domainEvents),
  usage: await db.select().from(usageCounters),
});
const projectInput = (clientId = "client") => ({
  ...getDefaultProjectFormValues(),
  name: " Project ",
  clientId,
  priority: "medium" as const,
  budgetType: "fixed" as const,
  budget: "0.29",
});
const taskInput = () =>
  taskFormSchema.parse({
    title: " Task ",
    projectId: "project",
    status: "done",
    estimateMinutes: 30,
    assigneeUserId: "b",
    tags: ["review"],
  });
describe("CF-052 session/key creation contract on PostgreSQL", () => {
  it("persists equal client normalization and truthful actor attribution", async () => {
    const input = {
      name: " Client ",
      company: " Acme ",
      contactName: " A ",
      contactEmail: " A@EXAMPLE.COM ",
      contactPhone: " ",
      notes: " ",
      status: "active" as const,
    };
    const session = await createClientForUser("a", input);
    const key = await createClientV1("org", input);
    const [s] = await db.select().from(clients).where(eq(clients.id, session.clientId));
    const [k] = await db.select().from(clients).where(eq(clients.id, key.clientId));
    const expected = {
      organizationId: "org",
      name: "Client",
      company: "Acme",
      contactName: "A",
      contactEmail: "a@example.com",
      contactPhone: null,
      notes: null,
      status: "active",
    };
    expect(s).toMatchObject({ ...expected, createdByUserId: "a" });
    expect(k).toMatchObject({ ...expected, createdByUserId: null });
    expect((await db.select().from(domainEvents)).map((e) => e.actorUserId).sort()).toEqual(
      ["a", null].sort(),
    );
  });
  it("uses the same project defaults, exact money and nullable metadata", async () => {
    const s = await createProjectForUser("a", projectInput());
    const k = await createProjectV1("org", {
      name: " Project ",
      clientId: "client",
      priority: "medium",
      budgetType: "fixed",
      budgetCents: 29,
    });
    for (const id of [s.projectId, k.projectId]) {
      const [row] = await db.select().from(projects).where(eq(projects.id, id));
      expect(row).toMatchObject({
        organizationId: "org",
        name: "Project",
        status: "planning",
        priority: "medium",
        budgetCents: 29,
        description: null,
        completedAt: null,
      });
    }
  });
  it.each(["foreign-client", "deleted-client", "missing"])(
    "rejects client %s through both adapters without writes/events",
    async (clientId) => {
      const before = await db.select().from(projects);
      await expect(createProjectForUser("a", projectInput(clientId))).rejects.toMatchObject({
        status: 404,
      });
      await expect(createProjectV1("org", { name: "Project", clientId })).rejects.toThrow(
        "Client not found.",
      );
      expect(await db.select().from(projects)).toEqual(before);
      expect(await db.select().from(domainEvents)).toEqual([]);
    },
  );
  it("creates matching task references, default columns, assignment and completion metadata", async () => {
    const input = taskInput();
    const s = await createTaskForUser("a", { ...input, reporterUserId: "outsider" });
    const k = await createTaskV1("org", { ...input, dueDate: null });
    for (const [id, actor] of [
      [s.taskId, "a"],
      [k.taskId, null],
    ] as const) {
      const [row] = await db.select().from(tasks).where(eq(tasks.id, id));
      expect(row).toMatchObject({
        organizationId: "org",
        title: "Task",
        status: "done",
        columnId: "first",
        assigneeUserId: "b",
        reporterUserId: actor,
        estimateMinutes: 30,
        tags: ["review"],
      });
      expect(row.refNumber).toMatch(/^CF-[A-F0-9]{8}$/);
      expect(row.completedAt).toBeInstanceOf(Date);
      expect(row.estimateSetAt).toBeInstanceOf(Date);
      expect(
        await db
          .select({ id: taskAssignees.userId })
          .from(taskAssignees)
          .where(eq(taskAssignees.taskId, id)),
      ).toEqual([{ id: "b" }]);
    }
  });
  it.each(["session", "key"])(
    "rejects a foreign assignee through %s without task, usage or outbox changes",
    async (kind) => {
      const before = await snapshot();
      const input = { ...taskInput(), assigneeUserId: "outsider" };
      await expect(
        kind === "session"
          ? createTaskForUser("a", input)
          : createTaskV1("org", { ...input, dueDate: null }),
      ).rejects.toMatchObject({ status: 422 });
      expect(await snapshot()).toEqual(before);
    },
  );
  it("rolls back a workspace task, usage and events when its assignment statement fails", async () => {
    const before = await snapshot();
    await raw(
      `alter table ${table("task_assignees")} add constraint cf052_fail check (false) not valid`,
    );
    await expect(
      createTaskForUser("a", { ...taskInput(), assigneeUserId: "b", assigneeUserIds: ["b"] }),
    ).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });
  it("rejects forged actors and missing capabilities before persistence", async () => {
    const actor = issueCommandActor({ kind: "api-key", organizationId: "org" }, ["clients:create"]);
    await expect(
      createClientCommand({ ...actor } as CommandActor, { name: "Client" }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      createTaskCommand(actor, { title: "Task", projectId: "project" }),
    ).rejects.toMatchObject({ status: 403 });
    expect(await db.select().from(domainEvents)).toEqual([]);
  });
  it("does not execute a command eagerly before an injected atomic writer accepts it", async () => {
    const before = await snapshot();
    const actor = issueCommandActor({ kind: "session", organizationId: "org", userId: "a" }, [
      "tasks:create",
    ]);
    const writer = vi.fn(async () => {
      throw new Error("Receipt unavailable");
    });
    await expect(
      createTaskCommand(actor, { title: "Task", projectId: "project" }, writer),
    ).rejects.toThrow("Receipt unavailable");
    expect(writer).toHaveBeenCalledOnce();
    expect(await snapshot()).toEqual(before);
  });
});
