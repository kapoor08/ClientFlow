import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { NeonHttpDatabase } from "drizzle-orm/neon-http";
import { db } from "@/server/db/client";
import { clients, projects } from "@/db/schema";
import { organizations } from "@/db/schemas/access";
import { user } from "@/db/auth-schema";
import { statusIncidents, statusIncidentUpdates } from "@/db/schemas/status";
import { tenantWhere, tenantRecordWhere } from "@/server/db/tenant-scope";
import { withTenant } from "@/server/db/with-tenant";
import { commitDomainBatch } from "@/server/outbox/commit";
import { incrementMonthlyUsage, checkMonthlyUsage } from "@/server/subscription/usage";
import { createClientCommand } from "@/server/commands/create";
import { issueCommandActor } from "@/server/commands/actor";
import { databaseQuotaError } from "@/server/subscription/quota-error";
import { PlanLimitError } from "@/server/subscription/plan-enforcement";
import { transitionOpenIncident } from "@/server/status/incident-transitions";

// No vi.mock/spies or substituted db/schema modules in this suite. Every table,
// constraint, function and trigger comes from the real original migration chain.
let orgA: string, orgB: string, clientA: string, clientB: string;
let fixtureIncidentId: string | undefined;
afterEach(async () => {
  // Global incident pagination must not see another test's synthetic incident.
  if (fixtureIncidentId) {
    await db.delete(statusIncidents).where(eq(statusIncidents.id, fixtureIncidentId));
    fixtureIncidentId = undefined;
  }
});
beforeAll(async () => {
  await db
    .insert(user)
    .values({ id: "cf084-actor", name: "Fixture actor", email: "cf084@example.invalid" });
});
beforeEach(async () => {
  orgA = randomUUID();
  orgB = randomUUID();
  clientA = randomUUID();
  clientB = randomUUID();
  await db.batch([
    db.insert(organizations).values([
      { id: orgA, name: "Tenant A", slug: orgA },
      { id: orgB, name: "Tenant B", slug: orgB },
    ]),
    db.insert(clients).values([
      { id: clientA, organizationId: orgA, name: "Client A", status: "active" },
      { id: clientB, organizationId: orgB, name: "Client B", status: "active" },
    ]),
  ]);
});
function postgresCode(error: unknown): string | undefined {
  const value = error as { code?: string; cause?: unknown };
  return value?.code || (value?.cause ? postgresCode(value.cause) : undefined);
}

describe("CF-084 application client against migrated PostgreSQL", () => {
  it("uses the actual Neon HTTP database, real schema and PostgreSQL data decoding", async () => {
    expect(db).toBeInstanceOf(NeonHttpDatabase);
    const result = await db.execute<{ name: string; routine: string }>(
      sql`select current_database() as name, to_regprocedure('public.clientflow_quota_limit(text,text)')::text as routine`,
    );
    expect(result.rows[0].name).toBe(process.env.CLIENTFLOW_DATABASE_TEST_NAME);
    expect(result.rows[0].routine).toBeTruthy();
    const [row] = await db.select().from(clients).where(eq(clients.id, clientA));
    expect(row).toMatchObject({ id: clientA, organizationId: orgA, name: "Client A" });
    expect(row.createdAt).toBeInstanceOf(Date);
  });
  it("exposes the real HTTP adapter's unsupported callback-transaction API", async () => {
    let called = false;
    await expect(
      db.transaction(async () => {
        called = true;
      }),
    ).rejects.toThrow("No transactions support in neon-http driver");
    expect(called).toBe(false);
  });
  it("commits domain writes and actor context in the same real HTTP batch", async () => {
    const id = randomUUID();
    const result = await commitDomainBatch("cf084-actor", [
      db.execute(sql`select current_setting('clientflow.actor_user_id',true) as actor`),
      db
        .insert(clients)
        .values({ id, organizationId: orgA, name: "Committed", status: "active" })
        .returning({ id: clients.id }),
    ]);
    expect(result[0]).toMatchObject({ rows: [{ actor: "cf084-actor" }] });
    expect(result[1]).toEqual([{ id }]);
    expect(await db.select().from(clients).where(eq(clients.id, id))).toHaveLength(1);
    const outside = await db.execute(
      sql`select coalesce(current_setting('clientflow.actor_user_id',true),'') as actor`,
    );
    expect(outside.rows).toEqual([{ actor: "" }]);
  });
  it("rolls back an earlier domain write when a later check constraint fails", async () => {
    const id = randomUUID();
    let caught: unknown;
    try {
      await commitDomainBatch("cf084-actor", [
        db
          .insert(clients)
          .values({ id, organizationId: orgA, name: "Must roll back", status: "active" }),
        db.insert(clients).values({
          id: randomUUID(),
          organizationId: orgA,
          name: "Invalid",
          status: "unsupported",
        }),
      ]);
    } catch (error) {
      caught = error;
    }
    expect(postgresCode(caught)).toBe("23514");
    expect(await db.select().from(clients).where(eq(clients.id, id))).toEqual([]);
  });
  it("scopes tenant reads and writes on the query itself", async () => {
    const rows = await db.select().from(clients).where(tenantWhere(clients, orgA));
    expect(rows.map((row) => row.id)).toEqual([clientA]);
    const changed = await db
      .update(clients)
      .set({ name: "Forbidden" })
      .where(tenantRecordWhere(clients, orgA, clientB))
      .returning();
    expect(changed).toEqual([]);
    expect((await db.select().from(clients).where(eq(clients.id, clientB)))[0].name).toBe(
      "Client B",
    );
  });
  it("rejects a cross-tenant reference through the migrated composite foreign key", async () => {
    let caught: unknown;
    try {
      await db.insert(projects).values({
        id: randomUUID(),
        organizationId: orgA,
        clientId: clientB,
        name: "Wrong tenant",
        status: "planning",
        // Historical rows skip live-client admission, so this proves the FK itself.
        deletedAt: new Date(),
      });
    } catch (error) {
      caught = error;
    }
    expect(postgresCode(caught)).toBe("23503");
    expect(await db.select().from(projects).where(tenantWhere(projects, orgA))).toEqual([]);
  });
  it("keeps concurrent tenant contexts and results distinct", async () => {
    const results = await Promise.all(
      [orgA, orgB, orgA, orgB].map((org) =>
        withTenant(org, [
          db.execute(sql`select current_setting('app.current_org_id',true) as tenant`),
          db.select({ id: clients.id }).from(clients).where(tenantWhere(clients, org)),
        ]),
      ),
    );
    results.forEach((result, index) => {
      expect(result[0].rows).toEqual([{ tenant: index % 2 === 0 ? orgA : orgB }]);
      expect(result[1]).toEqual([{ id: index % 2 === 0 ? clientA : clientB }]);
    });
    const outside = await db.execute(
      sql`select coalesce(current_setting('app.current_org_id',true),'') as tenant`,
    );
    expect(outside.rows).toEqual([{ tenant: "" }]);
  });
  it("preserves every concurrent metering increment and isolates other tenants", async () => {
    await Promise.all([
      ...Array.from({ length: 24 }, () => incrementMonthlyUsage(orgA, "cf084-test")),
      ...Array.from({ length: 3 }, () => incrementMonthlyUsage(orgB, "cf084-test")),
    ]);
    expect((await checkMonthlyUsage(orgA, "cf084-test", 100)).used).toBe(24);
    expect((await checkMonthlyUsage(orgB, "cf084-test", 100)).used).toBe(3);
  });
  it("enforces the final free-plan slot under concurrent production create commands", async () => {
    const actor = issueCommandActor({ kind: "api-key", organizationId: orgA }, ["clients:create"]);
    const outcomes = await Promise.allSettled(
      Array.from({ length: 12 }, (_, index) =>
        createClientCommand(actor, { name: `Parallel ${index}`, status: "active" }),
      ),
    );
    expect(outcomes.filter((result) => result.status === "fulfilled")).toHaveLength(4);
    for (const result of outcomes)
      if (result.status === "rejected")
        expect(
          result.reason instanceof PlanLimitError || Boolean(databaseQuotaError(result.reason)),
        ).toBe(true);
    expect(await db.select().from(clients).where(tenantWhere(clients, orgA))).toHaveLength(5);
    expect(await db.select().from(clients).where(tenantWhere(clients, orgB))).toHaveLength(1);
  });
  it("rolls back a production state transition when the timeline's user FK fails", async () => {
    const id = randomUUID();
    fixtureIncidentId = id;
    await db.insert(statusIncidents).values({
      id,
      slug: id,
      title: "Fixture incident",
      impact: "minor",
      currentState: "investigating",
    });
    await expect(
      transitionOpenIncident({
        incidentId: id,
        state: "identified",
        body: "Rollback",
        userId: "missing-user",
      }),
    ).rejects.toBeTruthy();
    expect(
      (await db.select().from(statusIncidents).where(eq(statusIncidents.id, id)))[0].currentState,
    ).toBe("investigating");
    expect(
      await db.select().from(statusIncidentUpdates).where(eq(statusIncidentUpdates.incidentId, id)),
    ).toEqual([]);
  });
  it("serializes concurrent resolutions and prevents a late timeline mutation", async () => {
    const id = randomUUID();
    fixtureIncidentId = id;
    await db.insert(statusIncidents).values({
      id,
      slug: id,
      title: "Concurrent incident",
      impact: "minor",
      currentState: "investigating",
    });
    const resolve = () =>
      transitionOpenIncident({
        incidentId: id,
        state: "resolved",
        body: "Resolved",
        userId: "cf084-actor",
      });
    const results = await Promise.all([resolve(), resolve()]);
    expect(results.filter(Boolean)).toEqual([id]);
    expect(
      (await db.select().from(statusIncidents).where(eq(statusIncidents.id, id)))[0].resolvedAt,
    ).toBeInstanceOf(Date);
    expect(
      await db.select().from(statusIncidentUpdates).where(eq(statusIncidentUpdates.incidentId, id)),
    ).toHaveLength(1);
    expect(
      await transitionOpenIncident({
        incidentId: id,
        state: "monitoring",
        body: "Late",
        userId: "cf084-actor",
      }),
    ).toBeNull();
  });
});
