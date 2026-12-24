import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, like, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  statusComponents,
  statusCheckResults,
  statusIncidents,
  statusIncidentComponents,
  statusIncidentUpdates,
} from "@/db/schema";
import { recordProbeResult } from "@/server/status/probe-lifecycle";
import { transitionOpenIncident } from "@/server/status/incident-transitions";
import { listActiveComponents, deriveBannerState } from "@/server/status/queries";
import { deriveCurrentState } from "@/server/status/state";
import { user } from "@/db/auth-schema";

const prefix = `recovery-${randomUUID()}`;
const ok = { success: true, latencyMs: 1 };
const failure = { success: false, latencyMs: 1 };
async function component(state: "operational" | "outage" = "operational") {
  const id = `${prefix}-${randomUUID()}`;
  const probeConfig = { kind: "signal" as const, signalKey: id, staleAfterMin: 90 };
  await db.insert(statusComponents).values({
    id,
    slug: id,
    name: "Recovery fixture",
    probeConfig,
    currentState: state,
    stateUpdatedAt: new Date(Date.now() - 600000),
    autoOpenIncidentAfterMin: 5,
  });
  return { id, probeConfig };
}
async function checks(id: string, ages: number[], success = true) {
  const now = Date.now();
  await db.insert(statusCheckResults).values(
    ages.map((age) => ({
      id: randomUUID(),
      componentId: id,
      success,
      checkedAt: new Date(now - age),
      latencyMs: 1,
    })),
  );
}
async function incident(
  ids: string[],
  options: { manual?: boolean; paused?: boolean; scheduled?: boolean } = {},
) {
  const id = `${prefix}-${randomUUID()}`;
  await db.insert(statusIncidents).values({
    id,
    slug: id,
    title: "Recovery fixture",
    currentState: "investigating",
    impact: "major",
    startedAt: new Date(Date.now() - 1200000),
    isAutoOpened: !options.manual,
    automationPaused: options.paused ?? false,
    isScheduled: options.scheduled ?? false,
  });
  await db
    .insert(statusIncidentComponents)
    .values(ids.map((componentId) => ({ incidentId: id, componentId })));
  return id;
}
async function getIncident(id: string) {
  return (await db.select().from(statusIncidents).where(eq(statusIncidents.id, id)))[0];
}
afterAll(async () => {
  // Automatically opened incidents have UUIDs, so also follow this fixture's links.
  await db.delete(statusIncidents).where(sql`
    ${statusIncidents.id} like ${`${prefix}%`}
    or ${statusIncidents.id} in (
      select incident_id from ${statusIncidentComponents}
      where component_id like ${`${prefix}%`}
    )
  `);
  await db.delete(statusComponents).where(like(statusComponents.id, `${prefix}%`));
  await db.delete(user).where(eq(user.id, prefix));
});

describe("serialized status recovery on real SQL", () => {
  it("backfills recorded manual takeover without changing incident state or history", async () => {
    const c = await component();
    const id = await incident([c.id]);
    const operator = `${prefix}-migration-operator`;
    await db
      .insert(user)
      .values({ id: operator, name: "Migration fixture", email: `${operator}@example.invalid` });
    try {
      await db.insert(statusIncidentUpdates).values({
        id: randomUUID(),
        incidentId: id,
        body: "Historical operator update",
        stateAtPost: "investigating",
        postedByUserId: operator,
      });
      const migration = readFileSync("drizzle/0059_status_incident_recovery.sql", "utf8");
      const backfill = migration.split("--> statement-breakpoint").at(-1)!;
      await db.execute(sql.raw(backfill));
      expect(await getIncident(id)).toMatchObject({
        automationPaused: true,
        currentState: "investigating",
        resolvedAt: null,
      });
      expect(
        await db
          .select()
          .from(statusIncidentUpdates)
          .where(eq(statusIncidentUpdates.incidentId, id)),
      ).toHaveLength(1);
    } finally {
      await db.delete(user).where(eq(user.id, operator));
    }
  });
  it("rolls back the check, state, incident and links if timeline insertion fails", async () => {
    const c = await component("outage");
    await checks(c.id, [60000, 120000, 180000], false);
    const before = await db
      .select()
      .from(statusCheckResults)
      .where(eq(statusCheckResults.componentId, c.id));
    await db.execute(
      sql`create function status_recovery_reject() returns trigger language plpgsql as $$ begin raise exception 'fixture timeline failure'; end $$`,
    );
    await db.execute(
      sql`create trigger status_recovery_reject before insert on status_incident_updates for each row execute function status_recovery_reject()`,
    );
    try {
      await expect(recordProbeResult(c, failure)).rejects.toThrow();
      expect(
        await db.select().from(statusCheckResults).where(eq(statusCheckResults.componentId, c.id)),
      ).toEqual(before);
      expect(
        await db
          .select()
          .from(statusIncidentComponents)
          .where(eq(statusIncidentComponents.componentId, c.id)),
      ).toHaveLength(0);
    } finally {
      await db.execute(sql`drop trigger status_recovery_reject on status_incident_updates`);
      await db.execute(sql`drop function status_recovery_reject()`);
    }
  });
  it("does not reopen the unique slug of a previously resolved outage window", async () => {
    const c = await component("outage");
    await checks(c.id, [60000, 120000, 180000], false);
    const opened = (await recordProbeResult(c, failure)).changes[0];
    expect(opened.kind).toBe("opened");
    await db
      .update(statusIncidents)
      .set({ resolvedAt: new Date(), currentState: "resolved" })
      .where(eq(statusIncidents.id, opened.incidentId));
    expect((await recordProbeResult(c, failure)).changes).toHaveLength(0);
    expect(
      await db
        .select()
        .from(statusIncidentComponents)
        .where(eq(statusIncidentComponents.componentId, c.id)),
    ).toHaveLength(1);
  });
  it("opens one incident and returns one notification event for overlapping outage probes", async () => {
    const c = await component("outage");
    await checks(c.id, [60000, 120000, 180000], false);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => recordProbeResult(c, failure)),
    );
    expect(results.flatMap((r) => r.changes).filter((r) => r.kind === "opened")).toHaveLength(1);
    const links = await db
      .select()
      .from(statusIncidentComponents)
      .where(eq(statusIncidentComponents.componentId, c.id));
    expect(links).toHaveLength(1);
    expect(
      await db
        .select()
        .from(statusIncidentUpdates)
        .where(eq(statusIncidentUpdates.incidentId, links[0].incidentId)),
    ).toHaveLength(1);
  });
  it("records monitoring and then one atomic resolution across concurrent cycles", async () => {
    const c = await component();
    const id = await incident([c.id]);
    await checks(c.id, [120000, 60000]);
    expect((await recordProbeResult(c, ok)).changes).toEqual([
      expect.objectContaining({ state: "monitoring" }),
    ]);
    // A new, evenly spaced five-check window, anchored in the recent past.
    await db.delete(statusCheckResults).where(eq(statusCheckResults.componentId, c.id));
    await checks(c.id, [240000, 180000, 120000, 60000]);
    const results = await Promise.all([recordProbeResult(c, ok), recordProbeResult(c, ok)]);
    expect(results.flatMap((r) => r.changes).filter((r) => r.state === "resolved")).toHaveLength(1);
    expect(await getIncident(id)).toMatchObject({
      currentState: "resolved",
      resolvedAt: expect.any(Date),
    });
    const timeline = await db
      .select()
      .from(statusIncidentUpdates)
      .where(eq(statusIncidentUpdates.incidentId, id));
    expect(timeline.map((r) => r.stateAtPost).sort()).toEqual(["monitoring", "resolved"]);
  });
  it("does not resolve after a burst of manual probe clicks", async () => {
    const c = await component();
    const id = await incident([c.id]);
    for (let n = 0; n < 6; n++) await recordProbeResult(c, ok);
    expect((await getIncident(id)).resolvedAt).toBeNull();
  });
  it.each([{ manual: true }, { paused: true }, { scheduled: true }])(
    "preserves operator and scheduled ownership %j",
    async (options) => {
      const c = await component();
      const id = await incident([c.id], options);
      await checks(c.id, [240000, 180000, 120000, 60000]);
      expect((await recordProbeResult(c, ok)).changes).toHaveLength(0);
      expect((await getIncident(id)).resolvedAt).toBeNull();
    },
  );
  it("requires fresh recovery for every affected active component", async () => {
    const a = await component(),
      b = await component();
    const id = await incident([a.id, b.id]);
    await checks(a.id, [240000, 180000, 120000, 60000]);
    await checks(b.id, [600000, 660000, 720000, 780000, 840000]);
    await recordProbeResult(a, ok);
    expect((await getIncident(id)).resolvedAt).toBeNull();
    await db.update(statusComponents).set({ isActive: false }).where(eq(statusComponents.id, b.id));
    await recordProbeResult(a, ok);
    expect((await getIncident(id)).resolvedAt).toBeNull();
  });
  it("returns a monitoring incident to investigating after a fresh failure", async () => {
    const c = await component();
    const id = await incident([c.id]);
    await checks(c.id, [120000, 60000]);
    await recordProbeResult(c, ok);
    expect((await getIncident(id)).currentState).toBe("monitoring");
    expect((await recordProbeResult(c, failure, new Date(Date.now() + 1))).changes).toEqual([
      expect.objectContaining({ state: "investigating" }),
    ]);
  });
  it("does not let a late old failure overwrite a newer healthy window", async () => {
    const c = await component();
    await checks(c.id, [240000, 180000, 120000, 60000, 0]);
    expect((await recordProbeResult(c, failure, new Date(Date.now() - 600000))).state).toBe(
      "operational",
    );
    expect(await deriveCurrentState(c.id)).toBe("operational");
  });
  it("holds automatic recovery during active scheduled maintenance", async () => {
    const c = await component();
    const id = await incident([c.id]);
    await checks(c.id, [120000, 60000]);
    await recordProbeResult(c, ok);
    const maintenance = await incident([c.id], { manual: true, scheduled: true });
    await db
      .update(statusIncidents)
      .set({
        scheduledFor: new Date(Date.now() - 60000),
        scheduledUntil: new Date(Date.now() + 600000),
      })
      .where(eq(statusIncidents.id, maintenance));
    const result = await recordProbeResult(c, failure, new Date(Date.now() + 1));
    expect(result.state).toBe("maintenance");
    expect(result.changes).toHaveLength(0);
    expect((await getIncident(id)).currentState).toBe("monitoring");
  });
  it("discards results whose configuration was changed while the request ran", async () => {
    const c = await component();
    await db
      .update(statusComponents)
      .set({ probeConfig: { kind: "stripe_balance" } })
      .where(eq(statusComponents.id, c.id));
    expect(await recordProbeResult(c, ok)).toEqual({ state: "unknown", changes: [] });
    expect(
      await db.select().from(statusCheckResults).where(eq(statusCheckResults.componentId, c.id)),
    ).toHaveLength(0);
  });
  it("persists manual takeover and prevents later automated resolution", async () => {
    await db
      .insert(user)
      .values({ id: prefix, name: "Recovery operator", email: `${prefix}@example.invalid` });
    const c = await component();
    const id = await incident([c.id]);
    await transitionOpenIncident({
      incidentId: id,
      state: "monitoring",
      body: "Operator owns this incident",
      userId: prefix,
    });
    await db.delete(user).where(eq(user.id, prefix));
    await checks(c.id, [240000, 180000, 120000, 60000]);
    await recordProbeResult(c, ok);
    expect(await getIncident(id)).toMatchObject({
      automationPaused: true,
      currentState: "monitoring",
      resolvedAt: null,
    });
  });
  it("uses actual check time and marks missing, stale and future evidence unknown", async () => {
    const fresh = await component(),
      stale = await component(),
      empty = await component(),
      future = await component();
    await checks(fresh.id, [0]);
    await checks(stale.id, [600000]);
    await checks(future.id, [-60000]);
    const rows = await listActiveComponents();
    expect(rows.find((r) => r.id === fresh.id)).toMatchObject({
      freshness: "fresh",
      currentState: "operational",
      lastCheckedAt: expect.any(Date),
    });
    for (const c of [stale, empty, future]) {
      const row = rows.find((r) => r.id === c.id)!;
      expect(row.currentState).toBe("unknown");
      expect(deriveBannerState([row])).toBe("unknown");
      expect(await deriveCurrentState(c.id)).toBe("unknown");
    }
  });
});
