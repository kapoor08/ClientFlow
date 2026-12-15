import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { organizations, plans, subscriptions, organizationCurrentSubscriptions } from "@/db/schema";
import { getBillingRecovery, startInitialTrial } from "@/server/subscription/recovery";
const prefix = `po020-${randomUUID()}`;
const id = (key: string) => `${prefix}-${key}`;
const keys = [
  "new",
  "race",
  "canceled",
  "expired",
  "pastdue",
  "history",
  "active",
  "disabled",
  "rollback",
];
beforeAll(async () => {
  await db.insert(plans).values([
    { id: id("free"), code: "free", name: "Free", trialDays: 7 },
    { id: id("paid"), code: id("paid"), name: "Paid" },
  ]);
  await db
    .insert(organizations)
    .values(keys.map((key) => ({ id: id(key), name: key, slug: id(key) })));
  for (const key of keys.filter((key) => !["new", "race", "disabled", "rollback"].includes(key))) {
    await db.insert(subscriptions).values({
      id: id(`sub-${key}`),
      organizationId: id(key),
      planId: id(key === "expired" ? "free" : "paid"),
      status:
        key === "expired"
          ? "trialing"
          : key === "pastdue"
            ? "past_due"
            : key === "active"
              ? "active"
              : "canceled",
      trialEndsAt: key === "expired" ? new Date(0) : null,
      stripeSubscriptionId: key === "pastdue" ? "sub_synthetic_provider" : null,
    });
    if (key !== "history")
      await db.insert(organizationCurrentSubscriptions).values({
        id: id(`ptr-${key}`),
        organizationId: id(key),
        subscriptionId: id(`sub-${key}`),
      });
  }
});
afterAll(async () => {
  await db
    .delete(organizationCurrentSubscriptions)
    .where(inArray(organizationCurrentSubscriptions.organizationId, keys.map(id)));
  await db.delete(subscriptions).where(inArray(subscriptions.organizationId, keys.map(id)));
  await db.delete(organizations).where(inArray(organizations.id, keys.map(id)));
  await db.delete(plans).where(inArray(plans.id, [id("free"), id("paid")]));
});
describe("subscription recovery and first-trial admission", () => {
  it.each(["inactive", "zero-days"])("does not offer or grant an %s trial", async (mode) => {
    await db
      .update(plans)
      .set(mode === "inactive" ? { isActive: false } : { trialDays: 0 })
      .where(eq(plans.id, id("free")));
    try {
      expect((await getBillingRecovery(id("disabled"))).canStartTrial).toBe(false);
      await expect(startInitialTrial(id("disabled"))).rejects.toMatchObject({
        code: "TRIAL_INELIGIBLE",
      });
      expect(
        await db
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.organizationId, id("disabled"))),
      ).toHaveLength(0);
    } finally {
      await db
        .update(plans)
        .set({ isActive: true, trialDays: 7 })
        .where(eq(plans.id, id("free")));
    }
  });
  it("rolls back the trial if creating its current pointer fails", async () => {
    await db.execute(
      sql`CREATE FUNCTION po020_reject_pointer() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic pointer failure'; END $$`,
    );
    await db.execute(
      sql`CREATE TRIGGER po020_reject_pointer BEFORE INSERT ON organization_current_subscriptions FOR EACH ROW EXECUTE FUNCTION po020_reject_pointer()`,
    );
    try {
      await expect(startInitialTrial(id("rollback"))).rejects.toThrow();
      expect(
        await db
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.organizationId, id("rollback"))),
      ).toHaveLength(0);
    } finally {
      await db.execute(
        sql`DROP TRIGGER po020_reject_pointer ON organization_current_subscriptions`,
      );
      await db.execute(sql`DROP FUNCTION po020_reject_pointer()`);
    }
  });
  it("offers a configured first trial only without subscription history", async () =>
    expect(await getBillingRecovery(id("new"))).toMatchObject({
      state: "new",
      canStartTrial: true,
      trialDays: 7,
      canCheckout: true,
    }));
  it.each(["canceled", "expired", "history"])(
    "rejects repeat trials for %s without modifying the subscription",
    async (key) => {
      const before = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, id(key)));
      expect((await getBillingRecovery(id(key))).canStartTrial).toBe(false);
      expect((await getBillingRecovery(id(key))).canCheckout).toBe(true);
      await expect(startInitialTrial(id(key))).rejects.toMatchObject({
        status: 409,
        code: "TRIAL_INELIGIBLE",
      });
      expect(
        await db
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.organizationId, id(key))),
      ).toEqual(before);
    },
  );
  it("routes provider-managed payment failures to billing and blocks checkout for accessible subscriptions", async () => {
    expect(await getBillingRecovery(id("pastdue"))).toMatchObject({
      state: "payment-required",
      canStartTrial: false,
      canCheckout: false,
    });
    expect(await getBillingRecovery(id("active"))).toMatchObject({
      state: "active",
      canStartTrial: false,
      canCheckout: false,
    });
  });
  it("creates one accessible trial atomically and allows safe retry", async () => {
    expect(await startInitialTrial(id("new"))).toEqual({ ok: true, hasAccess: true });
    expect(await startInitialTrial(id("new"))).toEqual({ ok: true, hasAccess: true });
    const rows = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, id("new")));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("trialing");
    expect(rows[0].trialEndsAt!.getTime() - rows[0].startedAt!.getTime()).toBe(7 * 86400000);
    expect(await getBillingRecovery(id("new"))).toMatchObject({
      state: "active",
      canStartTrial: false,
      canCheckout: true,
    });
  });
  it("serializes simultaneous trial requests without orphan subscriptions", async () => {
    const results = await Promise.all([
      startInitialTrial(id("race")),
      startInitialTrial(id("race")),
    ]);
    expect(results.every((result) => result.hasAccess)).toBe(true);
    expect(
      await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, id("race"))),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(organizationCurrentSubscriptions)
        .where(eq(organizationCurrentSubscriptions.organizationId, id("race"))),
    ).toHaveLength(1);
  });
});
