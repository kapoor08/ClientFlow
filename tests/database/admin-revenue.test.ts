import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  organizations,
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
  platformAnalyticsMonthlyMetrics,
} from "@/db/schema";
import { getCurrentRevenueStats } from "@/server/admin/revenue";
import { getAdminDashboardStats } from "@/server/admin/dashboard";
import { getAdminBillingStats, listAdminSubscriptions } from "@/server/admin/billing";
import { getPlatformStats, getMrrTrend } from "@/server/admin/analytics";
import { POST as rollover } from "@/app/api/cron/monthly-rollover/route";

const prefix = `po008-${randomUUID()}`;
const id = (suffix: string) => `${prefix}-${suffix}`;
beforeAll(async () => {
  await db.insert(plans).values(
    ["monthly", "annual"].map((key) => ({
      id: id(key),
      code: id(key),
      name: key,
      currencyCode: "USD",
      monthlyPriceCents: 2900,
      yearlyPriceCents: 120000,
    })),
  );
  await db
    .insert(organizations)
    .values(["a", "b"].map((key) => ({ id: id(key), name: id(key), slug: id(key) })));
  await db.insert(subscriptions).values([
    {
      id: id("sub-a"),
      organizationId: id("a"),
      planId: id("monthly"),
      status: "active",
      billingCycle: "monthly",
    },
    {
      id: id("sub-b"),
      organizationId: id("b"),
      planId: id("annual"),
      status: "active",
      billingCycle: "yearly",
    },
    {
      id: id("history"),
      organizationId: id("a"),
      planId: id("monthly"),
      status: "active",
      billingCycle: "monthly",
    },
  ]);
  await db.insert(organizationCurrentSubscriptions).values(
    ["a", "b"].map((key) => ({
      id: id(`pointer-${key}`),
      organizationId: id(key),
      subscriptionId: id(`sub-${key}`),
    })),
  );
});
beforeEach(async () => {
  await db
    .update(plans)
    .set({ currencyCode: "USD", monthlyPriceCents: 2900, yearlyPriceCents: 120000 })
    .where(inArray(plans.id, [id("monthly"), id("annual")]));
  await db
    .update(organizations)
    .set({ deletedAt: null })
    .where(inArray(organizations.id, [id("a"), id("b")]));
  await db
    .update(subscriptions)
    .set({ status: "active", cancelAtPeriodEnd: false, billingCycle: "monthly" })
    .where(eq(subscriptions.id, id("sub-a")));
  await db
    .update(subscriptions)
    .set({ status: "active", billingCycle: "yearly" })
    .where(eq(subscriptions.id, id("sub-b")));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await db
    .delete(organizationCurrentSubscriptions)
    .where(inArray(organizationCurrentSubscriptions.organizationId, [id("a"), id("b")]));
  await db.delete(subscriptions).where(inArray(subscriptions.organizationId, [id("a"), id("b")]));
  await db.delete(organizations).where(inArray(organizations.id, [id("a"), id("b")]));
  await db.delete(plans).where(inArray(plans.id, [id("monthly"), id("annual")]));
});
async function consistent(expected: number, count = 2) {
  const [revenue, dashboard, billing, analytics, trend, list] = await Promise.all([
    getCurrentRevenueStats(),
    getAdminDashboardStats(),
    getAdminBillingStats(),
    getPlatformStats(30),
    getMrrTrend(12),
    listAdminSubscriptions({ query: prefix }),
  ]);
  for (const result of [revenue, dashboard, billing, analytics])
    expect(result.mrrCents).toBe(expected);
  expect(revenue.arrCents).toBe(expected * 12);
  expect(billing.arrCents).toBe(expected * 12);
  expect(dashboard.revenueActiveSubscriptions).toBe(count);
  expect(trend.reduce((total, row) => total + row.mrrCents, 0)).toBe(expected);
  expect(list.data.reduce((total, row) => total + (row.mrrCents ?? 0), 0)).toBe(expected);
}
describe("consistent platform USD catalog MRR", () => {
  it("normalizes mixed monthly/annual subscriptions and excludes active historical rows", async () => {
    await consistent(12900);
    expect((await getAdminDashboardStats()).activeSubscriptions).toBe(2);
    expect(
      (await listAdminSubscriptions({ query: prefix })).data.map((row) => row.id),
    ).not.toContain(id("history"));
  });
  it("rounds each annual subscription to cents before summing", async () => {
    await db
      .update(subscriptions)
      .set({ billingCycle: "yearly" })
      .where(eq(subscriptions.id, id("sub-a")));
    await db
      .update(plans)
      .set({ yearlyPriceCents: 10001 })
      .where(inArray(plans.id, [id("monthly"), id("annual")]));
    await consistent(1666);
  });
  it.each(["EUR", null])(
    "does not count %s prices as USD or include them in USD ARPU",
    async (currencyCode) => {
      await db
        .update(plans)
        .set({ currencyCode })
        .where(eq(plans.id, id("annual")));
      await consistent(2900, 1);
      const row = (await listAdminSubscriptions({ query: prefix })).data.find(
        (row) => row.id === id("sub-b"),
      );
      expect(row?.mrrCents).toBeNull();
    },
  );
  it("accepts explicitly lowercase usd", async () => {
    await db
      .update(plans)
      .set({ currencyCode: "usd" })
      .where(eq(plans.id, id("annual")));
    await consistent(12900);
  });
  it.each(["trialing", "canceled", "past_due"])(
    "excludes %s subscriptions from MRR",
    async (status) => {
      await db
        .update(subscriptions)
        .set({ status })
        .where(eq(subscriptions.id, id("sub-b")));
      await consistent(2900, 1);
    },
  );
  it("keeps scheduled cancellation in MRR until the active subscription ends", async () => {
    await db
      .update(subscriptions)
      .set({ cancelAtPeriodEnd: true })
      .where(eq(subscriptions.id, id("sub-a")));
    await consistent(12900);
  });
  it("excludes deleted organizations", async () => {
    await db
      .update(organizations)
      .set({ deletedAt: new Date() })
      .where(eq(organizations.id, id("b")));
    await consistent(2900, 1);
  });
  it("does not fall back to monthly pricing for missing cycles or annual prices", async () => {
    await db
      .update(subscriptions)
      .set({ billingCycle: null })
      .where(eq(subscriptions.id, id("sub-a")));
    await db
      .update(plans)
      .set({ yearlyPriceCents: null })
      .where(eq(plans.id, id("annual")));
    await consistent(0, 0);
  });
  it("treats explicit zero pricing as zero revenue", async () => {
    await db
      .update(plans)
      .set({ monthlyPriceCents: 0, yearlyPriceCents: 0 })
      .where(inArray(plans.id, [id("monthly"), id("annual")]));
    await consistent(0);
  });
  it("writes the same live USD estimate into the platform monthly rollup", async () => {
    vi.stubEnv("CRON_SECRET", "po008-synthetic-cron-secret");
    const response = await rollover(
      new Request("http://localhost/api/cron/monthly-rollover", {
        method: "POST",
        headers: { authorization: "Bearer po008-synthetic-cron-secret" },
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.platformMonthlyRolledUp).toBe(1);
    const [row] = await db
      .select()
      .from(platformAnalyticsMonthlyMetrics)
      .where(eq(platformAnalyticsMonthlyMetrics.metricMonth, new Date(body.period)));
    expect(row).toMatchObject({ mrrCents: 12900, arrCents: 154800 });
    await db
      .delete(platformAnalyticsMonthlyMetrics)
      .where(eq(platformAnalyticsMonthlyMetrics.id, row.id));
  });
});
