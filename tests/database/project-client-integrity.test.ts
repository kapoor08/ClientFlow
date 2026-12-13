import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import { organizations, organizationMemberships, roles } from "@/db/schemas/access";
import { plans, subscriptions, organizationCurrentSubscriptions } from "@/db/schemas/billing";
import { clients, projects } from "@/db/schemas/work";
import { domainEvents } from "@/db/schemas/domain-events";
import {
  createProjectForUser,
  updateProjectForUser,
  restoreProjectForUser,
} from "@/server/projects";
import { getDefaultProjectFormValues } from "@/schemas/projects";
import { runWithWorkspaceActor } from "@/server/auth/workspace-scope";
import { connectFixtureDatabase } from "../../scripts/database-tests/connection.mjs";

const prefix = randomUUID();
const org = `${prefix}-org`,
  foreign = `${prefix}-foreign`,
  actor = `${prefix}-owner`;
let caseId = "";
const id = (name: string) => `${prefix}-${caseId}-${name}`;
const asOwner = <T>(operation: () => Promise<T>) =>
  runWithWorkspaceActor({ userId: actor, organizationId: org }, operation);
const input = (clientId: string) => ({
  ...getDefaultProjectFormValues(),
  clientId,
  name: "Changed",
});
async function eventCount() {
  const [row] = await db
    .select({ total: count() })
    .from(domainEvents)
    .where(and(eq(domainEvents.organizationId, org), eq(domainEvents.entityType, "project")));
  return row.total;
}
async function waitForBlock(blocker: number) {
  const until = Date.now() + 4000;
  while (Date.now() < until) {
    const result = await db.execute<{ blocked: boolean }>(
      sql`select exists(select 1 from pg_stat_activity where ${blocker} = any(pg_blocking_pids(pid))) as blocked`,
    );
    if (result.rows[0].blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Expected the project/client row-lock conflict to become observable.");
}

beforeAll(async () => {
  await db.insert(organizations).values([
    { id: org, name: "Project fixture", slug: org },
    { id: foreign, name: "Foreign fixture", slug: foreign },
  ]);
  await db
    .insert(user)
    .values({ id: actor, name: "Owner", email: `${actor}@example.invalid`, emailVerified: true });
  await db
    .insert(roles)
    .values({ id: `${prefix}-role`, key: "owner", name: "Owner", scope: "organization" })
    .onConflictDoNothing({ target: [roles.scope, roles.key] });
  const [role] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(and(eq(roles.scope, "organization"), eq(roles.key, "owner")));
  await db.insert(organizationMemberships).values({
    id: `${prefix}-membership`,
    userId: actor,
    organizationId: org,
    roleId: role.id,
    status: "active",
  });
  await db
    .insert(plans)
    .values({ id: `${prefix}-plan`, code: "professional", name: "Project plan" })
    .onConflictDoNothing({ target: plans.code });
  const [plan] = await db
    .select({ id: plans.id })
    .from(plans)
    .where(eq(plans.code, "professional"));
  await db
    .insert(subscriptions)
    .values({ id: `${prefix}-sub`, organizationId: org, planId: plan.id, status: "active" });
  await db
    .insert(organizationCurrentSubscriptions)
    .values({ id: `${prefix}-current`, organizationId: org, subscriptionId: `${prefix}-sub` });
});
beforeEach(async () => {
  caseId = randomUUID();
  await db.insert(clients).values([
    { id: id("live"), organizationId: org, name: "Live", status: "active" },
    { id: id("other"), organizationId: org, name: "Other", status: "active" },
    {
      id: id("deleted"),
      organizationId: org,
      name: "Deleted",
      status: "active",
      deletedAt: new Date(),
    },
    { id: id("foreign"), organizationId: foreign, name: "Foreign", status: "active" },
  ]);
  await db.insert(projects).values([
    {
      id: id("project"),
      organizationId: org,
      clientId: id("live"),
      name: "Original",
      status: "planning",
    },
    {
      id: id("archived"),
      organizationId: org,
      clientId: id("live"),
      name: "Archived",
      status: "planning",
      deletedAt: new Date(),
    },
    {
      id: id("foreign-project"),
      organizationId: foreign,
      clientId: id("foreign"),
      name: "Foreign",
      status: "planning",
    },
  ]);
});
afterEach(async () => {
  await db.delete(projects).where(inArray(projects.organizationId, [org, foreign]));
  await db.delete(clients).where(inArray(clients.organizationId, [org, foreign]));
});
afterAll(async () => {
  await db.delete(organizationMemberships).where(eq(organizationMemberships.organizationId, org));
  await db
    .delete(organizationCurrentSubscriptions)
    .where(eq(organizationCurrentSubscriptions.organizationId, org));
  await db.delete(subscriptions).where(eq(subscriptions.id, `${prefix}-sub`));
  await db.delete(roles).where(eq(roles.id, `${prefix}-role`));
  await db.delete(plans).where(eq(plans.id, `${prefix}-plan`));
});

describe("CF-103 project/client write admission on migrated PostgreSQL", () => {
  it.each(["deleted", "foreign", "missing"])(
    "rejects create and reassignment to %s without project events",
    async (target) => {
      const before = await eventCount();
      await expect(
        asOwner(() => createProjectForUser(actor, input(id(target)))),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        asOwner(() => updateProjectForUser(actor, id("project"), input(id(target)))),
      ).rejects.toMatchObject({ status: 404 });
      expect(await eventCount()).toBe(before);
      expect(
        (
          await db
            .select()
            .from(projects)
            .where(eq(projects.id, id("project")))
        )[0].name,
      ).toBe("Original");
    },
  );
  it("restores only against a live tenant client and keeps the composite FK validated", async () => {
    await asOwner(() => restoreProjectForUser(actor, id("archived")));
    expect(
      (
        await db
          .select()
          .from(projects)
          .where(eq(projects.id, id("archived")))
      )[0].deletedAt,
    ).toBeNull();
    await db
      .update(projects)
      .set({ deletedAt: new Date() })
      .where(eq(projects.id, id("archived")));
    await db
      .update(clients)
      .set({ deletedAt: new Date() })
      .where(eq(clients.id, id("live")));
    await expect(asOwner(() => restoreProjectForUser(actor, id("archived")))).rejects.toMatchObject(
      { status: 404 },
    );
    await expect(
      db
        .update(projects)
        .set({ deletedAt: null })
        .where(eq(projects.id, id("archived"))),
    ).rejects.toMatchObject({
      cause: { code: "P0001", message: "CF103_PROJECT_CLIENT_UNAVAILABLE" },
    });
    const result = await db.execute<{
      convalidated: boolean;
      condeferrable: boolean;
      condeferred: boolean;
    }>(
      sql`select convalidated, condeferrable, condeferred from pg_constraint where conname='projects_client_org_fk' and conrelid='public.projects'::regclass`,
    );
    expect(result.rows).toEqual([{ convalidated: true, condeferrable: true, condeferred: true }]);
  });
  it("denies foreign projects and direct cross-tenant or deleted-client insertion", async () => {
    await expect(
      asOwner(() => updateProjectForUser(actor, id("foreign-project"), input(id("live")))),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      asOwner(() => restoreProjectForUser(actor, id("foreign-project"))),
    ).rejects.toMatchObject({ status: 404 });
    for (const target of ["foreign", "deleted"])
      await expect(
        db.insert(projects).values({
          id: id(`bad-${target}`),
          organizationId: org,
          clientId: id(target),
          name: "Bad",
          status: "planning",
        }),
      ).rejects.toMatchObject({
        cause: { code: "P0001", message: "CF103_PROJECT_CLIENT_UNAVAILABLE" },
      });
  });
  it.each(["create", "update", "restore"])(
    "serializes %s against an archive that commits after preflight",
    async (operation) => {
      const archive = await connectFixtureDatabase();
      const target = operation === "update" ? id("other") : id("live");
      const before = await eventCount();
      let pending: Promise<{ value?: unknown; error?: unknown }> | undefined;
      try {
        await archive.query("BEGIN");
        const pid = (await archive.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]
          .pid;
        await archive.query(
          "update clients set deleted_at=clock_timestamp() at time zone 'UTC' where id=$1",
          [target],
        );
        pending = asOwner<unknown>(() =>
          operation === "create"
            ? createProjectForUser(actor, input(target))
            : operation === "update"
              ? updateProjectForUser(actor, id("project"), input(target))
              : restoreProjectForUser(actor, id("archived")),
        ).then(
          (value) => ({ value }),
          (error) => ({ error }),
        );
        await waitForBlock(pid);
        await archive.query("COMMIT");
        expect((await pending).error).toMatchObject({ status: 409, code: "CONFLICT" });
        expect(await eventCount()).toBe(before);
        const [project] = await db
          .select()
          .from(projects)
          .where(eq(projects.id, id(operation === "restore" ? "archived" : "project")));
        expect(project.clientId).toBe(id("live"));
        expect(project.name).toBe(operation === "restore" ? "Archived" : "Original");
        if (operation === "restore") expect(project.deletedAt).not.toBeNull();
      } finally {
        await archive.query("ROLLBACK");
        await pending;
        await archive.end();
      }
    },
  );
  it("rejects a project update if that project was archived after preflight", async () => {
    const archive = await connectFixtureDatabase();
    let pending: Promise<{ error?: unknown }> | undefined;
    try {
      await archive.query("BEGIN");
      const pid = (await archive.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]
        .pid;
      await archive.query(
        "update projects set deleted_at=clock_timestamp() at time zone 'UTC' where id=$1",
        [id("project")],
      );
      pending = asOwner(() => updateProjectForUser(actor, id("project"), input(id("other")))).then(
        () => ({}),
        (error) => ({ error }),
      );
      await waitForBlock(pid);
      await archive.query("COMMIT");
      expect((await pending).error).toMatchObject({ status: 409 });
      const [project] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, id("project")));
      expect(project.name).toBe("Original");
      expect(project.clientId).toBe(id("live"));
      expect(project.deletedAt).not.toBeNull();
    } finally {
      await archive.query("ROLLBACK");
      await pending;
      await archive.end();
    }
  });
  it("allows the pending project creation if the competing archive rolls back", async () => {
    const archive = await connectFixtureDatabase();
    let pending: Promise<unknown> | undefined;
    try {
      await archive.query("BEGIN");
      const pid = (await archive.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]
        .pid;
      await archive.query(
        "update clients set deleted_at=clock_timestamp() at time zone 'UTC' where id=$1",
        [id("live")],
      );
      pending = asOwner(() => createProjectForUser(actor, input(id("live"))));
      await waitForBlock(pid);
      await archive.query("ROLLBACK");
      expect(await pending).toHaveProperty("projectId");
    } finally {
      await archive.query("ROLLBACK");
      await pending;
      await archive.end();
    }
  });
  it("allows later client archival after a project commit while retaining the historical link", async () => {
    const writer = await connectFixtureDatabase(),
      archive = await connectFixtureDatabase();
    let pending: Promise<unknown> | undefined;
    try {
      await writer.query("BEGIN");
      const pid = (await writer.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]
        .pid;
      await writer.query(
        "insert into projects(id,organization_id,client_id,name,status) values($1,$2,$3,'Concurrent','planning')",
        [id("concurrent"), org, id("live")],
      );
      await archive.query("BEGIN");
      pending = archive.query(
        "update clients set deleted_at=clock_timestamp() at time zone 'UTC' where id=$1",
        [id("live")],
      );
      await waitForBlock(pid);
      await writer.query("COMMIT");
      await pending;
      await archive.query("COMMIT");
      const [project] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, id("concurrent")));
      expect(project.clientId).toBe(id("live"));
      expect(
        (
          await db
            .select()
            .from(clients)
            .where(eq(clients.id, id("live")))
        )[0].deletedAt,
      ).not.toBeNull();
    } finally {
      await writer.query("ROLLBACK");
      await pending;
      await archive.query("ROLLBACK");
      await Promise.all([writer.end(), archive.end()]);
    }
  });
});
