import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
const effects = vi.hoisted(() => ({
  session: vi.fn(),
  revalidate: vi.fn(),
  email: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/auth/session", () => ({ getServerSession: effects.session }));
vi.mock("next/cache", () => ({ revalidatePath: effects.revalidate }));
vi.mock("@/server/status/notifications", () => ({ dispatchIncidentEmails: effects.email }));
vi.mock("@/server/observability/logger", () => ({
  logger: { info: vi.fn(), error: effects.error },
}));
import { db, setup, reset, cleanup, raw, table } from "./transaction-harness";
import { user, session, account, twoFactorTable } from "@/db/auth-schema";
import {
  statusComponents,
  statusIncidents,
  statusIncidentUpdates,
  statusIncidentComponents,
} from "@/db/schemas/status";
import {
  createIncidentAction,
  addIncidentUpdateAction,
  resolveIncidentAction,
  updateIncidentMetaAction,
} from "@/server/actions/admin/status-incidents";
import { moveComponentAction } from "@/server/actions/admin/status-components";
import { maybeOpenAutoIncident } from "@/server/status/auto-incident";
import { anonymizeUser, scheduleDeletion } from "@/server/account/deletion";
import { withTenant } from "@/server/db/with-tenant";
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  await reset();
  vi.clearAllMocks();
  effects.session.mockResolvedValue({ user: { id: "actor", isPlatformAdmin: true } });
  effects.email.mockResolvedValue(undefined);
  await db.batch([
    db
      .insert(user)
      .values({ id: "actor", name: "Test actor", email: "cf024-fixture@example.invalid" }),
    db.insert(session).values({
      id: "session",
      userId: "actor",
      token: "fixture-only",
      expiresAt: new Date(Date.now() + 60000),
      updatedAt: new Date(),
    }),
    db
      .insert(account)
      .values({ id: "account", userId: "actor", accountId: "actor", providerId: "credential" }),
    db.insert(twoFactorTable).values({
      id: "factor",
      userId: "actor",
      secret: "fixture-only",
      backupCodes: "fixture-only",
    }),
    db.insert(statusComponents).values(
      [0, 1].map((displayOrder) => ({
        id: `component-${displayOrder}`,
        slug: `component-${displayOrder}`,
        name: `Component ${displayOrder}`,
        displayOrder,
        probeConfig: { kind: "signal" as const, signalKey: "fixture", staleAfterMin: 5 },
      })),
    ),
  ]);
});
const create = (componentIds = ["component-0"]) =>
  createIncidentAction({
    title: "Fixture outage",
    impact: "major",
    initialState: "investigating",
    initialBody: "Investigating",
    componentIds,
    isScheduled: false,
  });
const incidents = () => db.select().from(statusIncidents);
const updates = () => db.select().from(statusIncidentUpdates);
function clearEffects() {
  effects.revalidate.mockClear();
  effects.email.mockClear();
}

describe("CF-024 real Neon HTTP transactions in an isolated schema", () => {
  it("commits incident, initial timeline and all component links together", async () => {
    const result = await create(["component-0", "component-1"]);
    expect(result.error).toBeUndefined();
    expect(await incidents()).toHaveLength(1);
    expect(await updates()).toHaveLength(1);
    expect(await db.select().from(statusIncidentComponents)).toHaveLength(2);
    expect(effects.email).toHaveBeenCalledOnce();
  });
  it("rolls back the incident and timeline when the final component FK fails", async () => {
    expect((await create(["missing-component"])).error).toBeTruthy();
    expect(await incidents()).toHaveLength(0);
    expect(await updates()).toHaveLength(0);
    expect(effects.revalidate).not.toHaveBeenCalled();
    expect(effects.email).not.toHaveBeenCalled();
  });
  it("commits metadata/link replacement and restores both on a later FK failure", async () => {
    const { id } = await create();
    expect(
      await updateIncidentMetaAction(id!, {
        title: "Revised",
        impact: "minor",
        componentIds: ["component-1"],
      }),
    ).toEqual({});
    clearEffects();
    expect(
      (
        await updateIncidentMetaAction(id!, {
          title: "Must roll back",
          impact: "critical",
          componentIds: ["missing"],
        })
      ).error,
    ).toBeTruthy();
    expect((await incidents())[0].title).toBe("Revised");
    expect((await db.select().from(statusIncidentComponents))[0].componentId).toBe("component-1");
    expect(effects.revalidate).not.toHaveBeenCalled();
  });
  it("commits a state/timeline transition and rolls back state when timeline insertion fails", async () => {
    const { id } = await create();
    expect(
      await addIncidentUpdateAction(id!, { body: "Identified", stateAtPost: "identified" }),
    ).toEqual({});
    await raw(
      `alter table ${table("status_incident_updates")} add constraint cf024_reject check (body <> 'reject')`,
    );
    clearEffects();
    expect(
      (await addIncidentUpdateAction(id!, { body: "reject", stateAtPost: "monitoring" })).error,
    ).toBeTruthy();
    expect((await incidents())[0].currentState).toBe("identified");
    expect(await updates()).toHaveLength(2);
    expect(effects.email).not.toHaveBeenCalled();
  });
  it("rolls back failed resolution, then commits one resolution and denies later updates", async () => {
    const { id } = await create();
    await raw(
      `alter table ${table("status_incident_updates")} add constraint cf024_reject check (body <> 'reject')`,
    );
    expect((await resolveIncidentAction(id!, { body: "reject" })).error).toBeTruthy();
    expect((await incidents())[0].resolvedAt).toBeNull();
    expect(await resolveIncidentAction(id!)).toEqual({});
    expect((await incidents())[0].resolvedAt).toBeInstanceOf(Date);
    expect(await updates()).toHaveLength(2);
    clearEffects();
    expect(
      (await addIncidentUpdateAction(id!, { body: "Late update", stateAtPost: "monitoring" }))
        .error,
    ).toBeTruthy();
    expect((await resolveIncidentAction(id!)).error).toBeTruthy();
    expect(await updates()).toHaveLength(2);
    expect(effects.email).not.toHaveBeenCalled();
  });
  it("allows only one of two concurrent resolutions to append a timeline entry", async () => {
    const { id } = await create();
    clearEffects();
    const results = await Promise.all([resolveIncidentAction(id!), resolveIncidentAction(id!)]);
    expect(results.filter((result) => !result.error)).toHaveLength(1);
    expect(await updates()).toHaveLength(2);
    expect(effects.email).toHaveBeenCalledOnce();
  });
  it("commits component ordering and rolls back earlier row changes on a later failure", async () => {
    expect(await moveComponentAction("component-0", "down")).toEqual({});
    expect(
      (await db.select().from(statusComponents).where(eq(statusComponents.id, "component-0")))[0]
        .displayOrder,
    ).toBe(1);
    await raw(
      `alter table ${table("status_components")} add constraint cf024_reject check (not (id = 'component-0' and display_order = 0))`,
    );
    clearEffects();
    expect((await moveComponentAction("component-1", "down")).error).toBeTruthy();
    expect(
      (await db.select().from(statusComponents).where(eq(statusComponents.id, "component-1")))[0]
        .displayOrder,
    ).toBe(0);
    expect(effects.revalidate).not.toHaveBeenCalled();
  });
  it("commits automatic incidents and skips an already-covered outage", async () => {
    const started = new Date(Date.now() - 600000);
    await maybeOpenAutoIncident("component-0", "Component 0", "component-0", 1, started);
    expect(await incidents()).toHaveLength(1);
    expect(await updates()).toHaveLength(1);
    expect(effects.email).toHaveBeenCalledOnce();
    await maybeOpenAutoIncident("component-0", "Component 0", "component-0", 1, started);
    expect(await incidents()).toHaveLength(1);
    expect(effects.email).toHaveBeenCalledOnce();
  });
  it("rolls back an automatic incident on a component FK failure without notifications", async () => {
    await maybeOpenAutoIncident("missing", "Missing", "missing", 1, new Date(Date.now() - 600000));
    expect(await incidents()).toHaveLength(0);
    expect(await updates()).toHaveLength(0);
    expect(effects.email).not.toHaveBeenCalled();
    expect(effects.error).toHaveBeenCalledOnce();
  });
  it("handles the actual unique-slug error from a competing/previous auto incident", async () => {
    const started = new Date(Date.now() - 600000);
    await maybeOpenAutoIncident("component-0", "Component 0", "component-0", 1, started);
    await db.update(statusIncidents).set({ resolvedAt: new Date(), currentState: "resolved" });
    clearEffects();
    await maybeOpenAutoIncident("component-0", "Component 0", "component-0", 1, started);
    expect(await incidents()).toHaveLength(1);
    expect(effects.email).not.toHaveBeenCalled();
    expect(effects.error).not.toHaveBeenCalled();
  });
  it("commits anonymization with credential, factor and session removal", async () => {
    await anonymizeUser("actor");
    const [row] = await db.select().from(user);
    expect(row).toMatchObject({
      isSuspended: true,
      name: "Deleted user",
      isPlatformAdmin: false,
      emailVerified: false,
    });
    expect(row.deletedAt).toBeInstanceOf(Date);
    expect(await db.select().from(session)).toHaveLength(0);
    expect(await db.select().from(account)).toHaveLength(0);
    expect(await db.select().from(twoFactorTable)).toHaveLength(0);
  });
  it("restores credentials, factors and sessions when the final anonymization write fails", async () => {
    await raw(
      `alter table ${table("user")} add constraint cf024_reject check (name <> 'Deleted user')`,
    );
    await expect(anonymizeUser("actor")).rejects.toThrow();
    expect((await db.select().from(user))[0].isSuspended).toBe(false);
    for (const source of [session, account, twoFactorTable])
      expect(await db.select().from(source)).toHaveLength(1);
  });
  it("schedules deletion and revokes sessions in one commit", async () => {
    const result = await scheduleDeletion("actor");
    expect((await db.select().from(user))[0].deletionScheduledAt).toEqual(result.scheduledFor);
    expect(await db.select().from(session)).toHaveLength(0);
    expect((await scheduleDeletion("actor")).scheduledFor).toEqual(result.scheduledFor);
  });
  it("rolls back the deletion deadline if session deletion fails later in the batch", async () => {
    await raw(
      `create trigger cf024_reject_delete before delete on ${table("session")} for each row execute function ${table("reject_change")}()`,
    );
    await expect(scheduleDeletion("actor")).rejects.toThrow();
    expect((await db.select().from(user))[0].deletionScheduledAt).toBeNull();
    expect(await db.select().from(session)).toHaveLength(1);
  });
  it("binds exact tenant context inside each HTTP batch without session-level leakage", async () => {
    for (const organizationId of ["org-a", "org-b' ; select 1 --"]) {
      const [result] = await withTenant(organizationId, [
        db.execute<{ tenant: string }>(
          sql`select current_setting('app.current_org_id', true) as tenant`,
        ),
      ]);
      expect(result.rows[0].tenant).toBe(organizationId);
    }
    const outside = await db.execute<{ tenant: string | null }>(
      sql`select current_setting('app.current_org_id', true) as tenant`,
    );
    expect(outside.rows[0].tenant || null).toBeNull();
  });
  it("rolls back a tenant batch after an earlier write and clears its local context", async () => {
    await expect(
      withTenant("org-a", [
        db.update(user).set({ name: "Must roll back" }),
        db.execute(sql`select 1 / 0`),
      ]),
    ).rejects.toThrow();
    expect((await db.select().from(user))[0].name).toBe("Test actor");
    const outside = await db.execute<{ tenant: string | null }>(
      sql`select current_setting('app.current_org_id', true) as tenant`,
    );
    expect(outside.rows[0].tenant || null).toBeNull();
  });
});
