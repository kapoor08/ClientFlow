import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
const provider = vi.hoisted(() => ({ retrieve: vi.fn(), update: vi.fn(), configured: true }));
vi.mock("@/server/third-party/stripe", () => ({
  stripe: { subscriptions: { retrieve: provider.retrieve, update: provider.update } },
  get isStripeConfigured() {
    return provider.configured;
  },
  withStripeBreaker: async (_label: string, operation: () => Promise<unknown>) => operation(),
}));
import { randomUUID } from "node:crypto";
import { neonConfig } from "@neondatabase/serverless";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import {
  organizations,
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
  platformAdminActions,
} from "@/db/schema";
import {
  changeSubscriptionPlan,
  extendTrial,
  listAdminSubscriptions,
  setCancelAtPeriodEnd,
} from "@/server/admin/billing";
const prefix = `po005-${randomUUID()}`;
const id = (s: string) => `${prefix}-${s}`;
beforeAll(async () => {
  await db.insert(user).values({
    id: id("admin"),
    name: "Synthetic admin",
    email: `${prefix}@example.invalid`,
    emailVerified: true,
    isPlatformAdmin: true,
  });
  await db.insert(organizations).values({ id: id("org"), name: prefix, slug: prefix });
  await db.insert(plans).values([
    { id: id("current"), code: id("current"), name: "Current" },
    { id: id("next"), code: id("next"), name: "Next" },
    { id: id("retired"), code: id("retired"), name: "Retired", isActive: false },
  ]);
  await db.insert(subscriptions).values([
    { id: id("sub"), organizationId: id("org"), planId: id("current"), status: "active" },
    { id: id("old-sub"), organizationId: id("org"), planId: id("current"), status: "canceled" },
  ]);
  await db
    .insert(organizationCurrentSubscriptions)
    .values({ id: id("pointer"), organizationId: id("org"), subscriptionId: id("sub") });
});
beforeEach(async () => {
  vi.resetAllMocks();
  provider.configured = true;
  await db
    .delete(platformAdminActions)
    .where(eq(platformAdminActions.platformAdminUserId, id("admin")));
  await db
    .update(subscriptions)
    .set({
      planId: id("current"),
      trialEndsAt: null,
      status: "active",
      cancelAtPeriodEnd: false,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
    })
    .where(eq(subscriptions.id, id("sub")));
  await db
    .update(plans)
    .set({ isActive: true })
    .where(eq(plans.id, id("next")));
});

describe("Stripe-backed cancellation with real local persistence", () => {
  const remote = (cancel = false) => ({
    id: "sub_fixture",
    customer: "cus_fixture",
    status: "active",
    cancel_at_period_end: cancel,
    metadata: { organizationId: id("org") },
  });
  beforeEach(async () => {
    await db
      .update(subscriptions)
      .set({ stripeSubscriptionId: "sub_fixture", stripeCustomerId: "cus_fixture" })
      .where(eq(subscriptions.id, id("sub")));
    provider.retrieve.mockResolvedValue(remote());
    provider.update.mockImplementation(async (_id, values) => remote(values.cancel_at_period_end));
  });
  async function state() {
    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, id("sub")));
    const audit = await db
      .select()
      .from(platformAdminActions)
      .where(eq(platformAdminActions.entityId, id("sub")));
    return { sub, audit };
  }
  it("schedules cancellation in Stripe and exposes the state in billing", async () => {
    await setCancelAtPeriodEnd(id("sub"), true, id("admin"));
    expect(provider.update).toHaveBeenCalledWith(
      "sub_fixture",
      { cancel_at_period_end: true },
      { idempotencyKey: expect.stringMatching(/^admin-cancel-/) },
    );
    const { sub, audit } = await state();
    expect(sub).toMatchObject({ status: "active", cancelAtPeriodEnd: true });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "set_cancel_at_period_end",
      platformAdminUserId: id("admin"),
      beforeSnapshot: { cancelAtPeriodEnd: false },
      afterSnapshot: { cancelAtPeriodEnd: true },
    });
    expect((await listAdminSubscriptions({ query: prefix })).data[0]).toMatchObject({
      cancelAtPeriodEnd: true,
      stripeSubscriptionId: "sub_fixture",
    });
  });
  it("resumes scheduled renewal in Stripe", async () => {
    await db
      .update(subscriptions)
      .set({ cancelAtPeriodEnd: true })
      .where(eq(subscriptions.id, id("sub")));
    provider.retrieve.mockResolvedValue(remote(true));
    await setCancelAtPeriodEnd(id("sub"), false, id("admin"));
    expect(provider.update).toHaveBeenCalledWith(
      "sub_fixture",
      { cancel_at_period_end: false },
      expect.any(Object),
    );
    const { sub, audit } = await state();
    expect(sub.cancelAtPeriodEnd).toBe(false);
    expect(audit[0]).toMatchObject({
      action: "resume_subscription",
      beforeSnapshot: { cancelAtPeriodEnd: true },
      afterSnapshot: { cancelAtPeriodEnd: false },
    });
  });
  it("repairs a legacy local flag without skipping Stripe", async () => {
    await db
      .update(subscriptions)
      .set({ cancelAtPeriodEnd: true })
      .where(eq(subscriptions.id, id("sub")));
    await setCancelAtPeriodEnd(id("sub"), true, id("admin"));
    expect(provider.update).toHaveBeenCalledOnce();
  });
  it("reconciles a confirmed provider state without an unnecessary provider update", async () => {
    provider.retrieve.mockResolvedValue(remote(true));
    await setCancelAtPeriodEnd(id("sub"), true, id("admin"));
    expect(provider.update).not.toHaveBeenCalled();
    expect((await state()).sub.cancelAtPeriodEnd).toBe(true);
  });
  it.each(["retrieve", "update"] as const)(
    "leaves local state and audit untouched on %s failure",
    async (method) => {
      provider[method].mockRejectedValue(new Error("provider unavailable"));
      await expect(setCancelAtPeriodEnd(id("sub"), true, id("admin"))).rejects.toThrow();
      expect((await state()).sub.cancelAtPeriodEnd).toBe(false);
      expect((await state()).audit).toHaveLength(0);
    },
  );
  it.each([
    "missing",
    "historical",
    "canceled",
    "unlinked",
    "unconfigured",
    "wrong-customer",
    "remote-canceled",
  ])("rejects %s before changing provider or local state", async (kind) => {
    if (kind === "canceled")
      await db
        .update(subscriptions)
        .set({ status: "canceled" })
        .where(eq(subscriptions.id, id("sub")));
    if (kind === "unlinked")
      await db
        .update(subscriptions)
        .set({ stripeSubscriptionId: null })
        .where(eq(subscriptions.id, id("sub")));
    if (kind === "unconfigured") provider.configured = false;
    if (kind === "wrong-customer")
      provider.retrieve.mockResolvedValue({ ...remote(), customer: "cus_wrong" });
    if (kind === "remote-canceled")
      provider.retrieve.mockResolvedValue({ ...remote(), status: "canceled" });
    await expect(
      setCancelAtPeriodEnd(
        id(kind === "missing" ? "missing" : kind === "historical" ? "old-sub" : "sub"),
        true,
        id("admin"),
      ),
    ).rejects.toThrow();
    expect(provider.update).not.toHaveBeenCalled();
    expect((await state()).sub.cancelAtPeriodEnd).toBe(false);
    expect((await state()).audit).toHaveLength(0);
  });
  it("does not persist an unconfirmed provider response", async () => {
    provider.update.mockResolvedValue(remote(false));
    await expect(setCancelAtPeriodEnd(id("sub"), true, id("admin"))).rejects.toMatchObject({
      status: 409,
    });
    expect((await state()).audit).toHaveLength(0);
    expect((await state()).sub.cancelAtPeriodEnd).toBe(false);
  });
  it("reports provider success with local audit failure without claiming full success", async () => {
    await expect(setCancelAtPeriodEnd(id("sub"), true, id("missing-admin"))).rejects.toThrow(
      "Stripe confirmed the change, but local confirmation failed",
    );
    expect(provider.update).toHaveBeenCalledOnce();
    expect((await state()).sub.cancelAtPeriodEnd).toBe(false);
    expect((await state()).audit).toHaveLength(0);
  });
  it("does not overwrite a subscription ended during the provider request", async () => {
    provider.update.mockImplementation(async () => {
      await db
        .update(subscriptions)
        .set({ status: "canceled" })
        .where(eq(subscriptions.id, id("sub")));
      return remote(true);
    });
    await expect(setCancelAtPeriodEnd(id("sub"), true, id("admin"))).rejects.toThrow(
      "local confirmation failed",
    );
    const { sub, audit } = await state();
    expect(sub).toMatchObject({ status: "canceled", cancelAtPeriodEnd: false });
    expect(audit).toHaveLength(0);
  });
});
afterAll(async () => {
  await db
    .delete(platformAdminActions)
    .where(eq(platformAdminActions.platformAdminUserId, id("admin")));
  await db
    .delete(organizationCurrentSubscriptions)
    .where(eq(organizationCurrentSubscriptions.id, id("pointer")));
  await db.delete(subscriptions).where(eq(subscriptions.organizationId, id("org")));
  await db.delete(organizations).where(eq(organizations.id, id("org")));
  await db.delete(plans).where(inArray(plans.id, [id("current"), id("next"), id("retired")]));
  await db.delete(user).where(eq(user.id, id("admin")));
});
async function unchanged() {
  const [sub] = await db
    .select({ planId: subscriptions.planId })
    .from(subscriptions)
    .where(eq(subscriptions.id, id("sub")));
  expect(sub.planId).toBe(id("current"));
  expect(
    await db
      .select()
      .from(platformAdminActions)
      .where(eq(platformAdminActions.platformAdminUserId, id("admin"))),
  ).toHaveLength(0);
}
describe("real database plan changes", () => {
  async function interleaveAfterRead(
    read: number,
    operation: () => Promise<unknown>,
    change = () => changeSubscriptionPlan(id("sub"), id("next"), id("admin"), "Support override"),
  ) {
    const original = neonConfig.fetchFunction;
    const nativeFetch: typeof globalThis.fetch = original ?? globalThis.fetch;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0,
      paused = false;
    neonConfig.fetchFunction = async (...args: Parameters<typeof globalThis.fetch>) => {
      const response = await nativeFetch(...args);
      if (++calls === read) {
        paused = true;
        await gate;
      }
      return response;
    };
    const outcome = change().then(
      () => null,
      (error) => error,
    );
    try {
      await expect.poll(() => paused, { timeout: 10000 }).toBe(true);
      await operation();
      release();
      expect(await outcome).toMatchObject({ status: 409 });
      expect(
        await db
          .select()
          .from(platformAdminActions)
          .where(eq(platformAdminActions.platformAdminUserId, id("admin"))),
      ).toHaveLength(0);
    } finally {
      release();
      neonConfig.fetchFunction = original;
      await outcome;
    }
  }
  it("projects the current plan ID separately from the organization ID", async () => {
    const list = await listAdminSubscriptions({ query: prefix });
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject({
      id: id("sub"),
      organizationId: id("org"),
      planId: id("current"),
    });
  });
  it.each(["missing", "org", "retired", "current"])(
    "rejects invalid target %s without changing data or audit",
    async (target) => {
      await expect(
        changeSubscriptionPlan(id("sub"), id(target), id("admin"), "Support override"),
      ).rejects.toMatchObject({ status: target === "missing" || target === "org" ? 404 : 422 });
      await unchanged();
    },
  );
  it("rejects a missing subscription without an audit entry", async () => {
    await expect(
      changeSubscriptionPlan(id("missing-sub"), id("next"), id("admin"), "Support override"),
    ).rejects.toMatchObject({ status: 404 });
    await unchanged();
  });
  it("rejects historical subscriptions that are no longer current", async () => {
    await expect(
      changeSubscriptionPlan(id("old-sub"), id("next"), id("admin"), "Support override"),
    ).rejects.toMatchObject({ status: 409 });
    await unchanged();
  });
  it("does not overwrite a plan changed concurrently after the subscription read", async () => {
    await interleaveAfterRead(1, () =>
      db
        .update(subscriptions)
        .set({ planId: id("next") })
        .where(eq(subscriptions.id, id("sub"))),
    );
    const [sub] = await db
      .select({ planId: subscriptions.planId })
      .from(subscriptions)
      .where(eq(subscriptions.id, id("sub")));
    expect(sub.planId).toBe(id("next"));
  });
  it("rejects a target retired after the eligibility read but before the update", async () => {
    await interleaveAfterRead(2, () =>
      db
        .update(plans)
        .set({ isActive: false })
        .where(eq(plans.id, id("next"))),
    );
    await unchanged();
  });
  it("updates the current subscription and records exactly one audit action", async () => {
    await changeSubscriptionPlan(id("sub"), id("next"), id("admin"), "  Support override  ");
    const [sub] = await db
      .select({ planId: subscriptions.planId, status: subscriptions.status })
      .from(subscriptions)
      .where(eq(subscriptions.id, id("sub")));
    expect(sub).toEqual({ planId: id("next"), status: "active" });
    const audit = await db
      .select()
      .from(platformAdminActions)
      .where(eq(platformAdminActions.platformAdminUserId, id("admin")));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      entityId: id("sub"),
      organizationId: id("org"),
      action: "change_subscription_plan",
      platformAdminUserId: id("admin"),
      reason: "Support override",
      beforeSnapshot: { planId: id("current") },
      afterSnapshot: { newPlanId: id("next") },
    });
  });
  it("allows migration from a retired current plan to an active plan", async () => {
    await db
      .update(subscriptions)
      .set({ planId: id("retired") })
      .where(eq(subscriptions.id, id("sub")));
    await changeSubscriptionPlan(id("sub"), id("next"), id("admin"), "Support override");
    const [sub] = await db
      .select({ planId: subscriptions.planId })
      .from(subscriptions)
      .where(eq(subscriptions.id, id("sub")));
    expect(sub.planId).toBe(id("next"));
  });
  it.each(["", "   ", "ab", "x".repeat(501)])(
    "rejects invalid audit reason %# before changing data",
    async (reason) => {
      await expect(
        changeSubscriptionPlan(id("sub"), id("next"), id("admin"), reason),
      ).rejects.toMatchObject({ status: 422 });
      await expect(extendTrial(id("sub"), 7, id("admin"), reason)).rejects.toMatchObject({
        status: 422,
      });
      await unchanged();
    },
  );
  it.each(["plan", "trial"])("rolls back %s mutation if the audit insert fails", async (kind) => {
    const operation =
      kind === "plan"
        ? changeSubscriptionPlan(id("sub"), id("next"), id("missing-admin"), "Audit rollback test")
        : extendTrial(id("sub"), 7, id("missing-admin"), "Audit rollback test");
    await expect(operation).rejects.toBeDefined();
    await unchanged();
    const [sub] = await db
      .select({ trialEndsAt: subscriptions.trialEndsAt })
      .from(subscriptions)
      .where(eq(subscriptions.id, id("sub")));
    expect(sub.trialEndsAt).toBeNull();
  });
  it.each([null, new Date("2020-01-01T00:00:00.000Z"), new Date("2099-01-01T00:00:00.000Z")])(
    "records trial reason and accurate before/after dates for %s",
    async (oldEnd) => {
      await db
        .update(subscriptions)
        .set({ trialEndsAt: oldEnd })
        .where(eq(subscriptions.id, id("sub")));
      const started = Date.now();
      const end = await extendTrial(id("sub"), 7, id("admin"), "  Customer evaluation  ");
      if (oldEnd && oldEnd.getTime() > started)
        expect(end.getTime() - oldEnd.getTime()).toBe(7 * 86400000);
      else expect(end.getTime()).toBeGreaterThanOrEqual(started + 7 * 86400000);
      const [sub] = await db
        .select({ trialEndsAt: subscriptions.trialEndsAt })
        .from(subscriptions)
        .where(eq(subscriptions.id, id("sub")));
      expect(sub.trialEndsAt).toEqual(end);
      const audit = await db
        .select()
        .from(platformAdminActions)
        .where(eq(platformAdminActions.platformAdminUserId, id("admin")));
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        action: "extend_trial",
        entityId: id("sub"),
        organizationId: id("org"),
        platformAdminUserId: id("admin"),
        reason: "Customer evaluation",
        beforeSnapshot: { trialEndsAt: oldEnd?.toISOString() ?? null },
        afterSnapshot: { days: 7, trialEndsAt: end.toISOString() },
      });
    },
  );
  it("rejects a missing or historical trial without an audit entry", async () => {
    await expect(
      extendTrial(id("missing-sub"), 7, id("admin"), "Support extension"),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      extendTrial(id("old-sub"), 7, id("admin"), "Support extension"),
    ).rejects.toMatchObject({ status: 409 });
    await unchanged();
  });
  it("rejects a stale trial extension without recording an inaccurate snapshot", async () => {
    const winnerEnd = new Date("2099-02-01T00:00:00.000Z");
    await interleaveAfterRead(
      1,
      () =>
        db
          .update(subscriptions)
          .set({ trialEndsAt: winnerEnd })
          .where(eq(subscriptions.id, id("sub"))),
      async () => {
        await extendTrial(id("sub"), 7, id("admin"), "Customer evaluation");
      },
    );
    const [sub] = await db
      .select({ trialEndsAt: subscriptions.trialEndsAt })
      .from(subscriptions)
      .where(eq(subscriptions.id, id("sub")));
    expect(sub.trialEndsAt).toEqual(winnerEnd);
  });
  it.each([0, -1, 366, 1.5, Number.NaN])("rejects invalid extension days %s", async (days) => {
    await expect(
      extendTrial(id("sub"), days, id("admin"), "Customer evaluation"),
    ).rejects.toMatchObject({ status: 422 });
    await unchanged();
  });
});
