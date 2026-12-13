import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

const fixture = vi.hoisted(() => ({
  instant: "2026-12-01T00:00:00Z",
  organizationId: "usage-east",
  stripeList: vi.fn(() => {
    throw new Error("Unexpected Stripe request");
  }),
}));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({ organizationId: fixture.organizationId }),
}));
vi.mock("@/server/third-party/stripe", () => ({
  stripe: { invoices: { list: fixture.stripeList } },
}));
vi.mock("@/server/subscription/usage-period", async () => {
  const actual = await vi.importActual<typeof import("@/server/subscription/usage-period")>(
    "@/server/subscription/usage-period",
  );
  return {
    ...actual,
    utcUsageMonth: () => actual.utcUsageMonth(sql`${fixture.instant}::timestamptz`),
  };
});

import { db, setup, reset, cleanup, rawInTimezone } from "./transaction-harness";
import { organizations } from "@/db/schemas/access";
import { plans, subscriptions, organizationCurrentSubscriptions } from "@/db/schemas/billing";
import { getBillingContextForUser } from "@/server/billing";
import { checkMonthlyUsage, incrementMonthlyUsage } from "@/server/subscription/usage";

beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  await reset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  await db.insert(organizations).values([
    { id: "usage-east", name: "East", slug: "usage-east", timezone: "Asia/Kolkata" },
    { id: "usage-west", name: "West", slug: "usage-west", timezone: "America/Los_Angeles" },
  ]);
  await db.insert(plans).values({ id: "usage-plan", code: "free", name: "Fixture" });
  await db.insert(subscriptions).values([
    {
      id: "usage-monthly",
      organizationId: "usage-east",
      planId: "usage-plan",
      status: "active",
      billingCycle: "monthly",
      currentPeriodStart: new Date("2026-11-15T00:00:00Z"),
      currentPeriodEnd: new Date("2026-12-15T00:00:00Z"),
    },
    {
      id: "usage-yearly",
      organizationId: "usage-west",
      planId: "usage-plan",
      status: "active",
      billingCycle: "yearly",
      currentPeriodStart: new Date("2026-06-15T00:00:00Z"),
      currentPeriodEnd: new Date("2027-06-15T00:00:00Z"),
    },
  ]);
  await db.insert(organizationCurrentSubscriptions).values([
    { id: "east-pointer", organizationId: "usage-east", subscriptionId: "usage-monthly" },
    { id: "west-pointer", organizationId: "usage-west", subscriptionId: "usage-yearly" },
  ]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  expect(fixture.stripeList).not.toHaveBeenCalled();
});

const boundaries = [
  ["2026-11-30T23:59:59.999Z", "2026-12-01T00:00:00Z"],
  ["2026-12-31T23:59:59.999Z", "2027-01-01T00:00:00Z"],
  ["2028-02-29T23:59:59.999Z", "2028-03-01T00:00:00Z"],
];
const features = ["tasks_created", "comments_created", "files_uploaded"];

describe("CF-059 UTC usage display and enforcement", () => {
  it.each(boundaries)("billing and quota checks agree across %s", async (before, after) => {
    for (const org of ["usage-east", "usage-west"]) {
      fixture.instant = before;
      for (const feature of features) await incrementMonthlyUsage(org, feature);
      fixture.instant = after;
      for (const feature of features) {
        await incrementMonthlyUsage(org, feature);
        await incrementMonthlyUsage(org, feature);
      }
    }
    // Only Date is faked: network and timeout clocks remain real. Each deployment
    // TZ must show the database-selected UTC month even when local dates differ.
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const instant of [before, after]) {
      fixture.instant = instant;
      vi.setSystemTime(new Date(instant));
      const expected = instant === before ? 1 : 2;
      for (const org of ["usage-east", "usage-west"]) {
        fixture.organizationId = org;
        const billing = await getBillingContextForUser("fixture-user");
        expect(billing).not.toBeNull();
        expect(billing!.subscription?.billingCycle).toBe(
          org === "usage-east" ? "monthly" : "yearly",
        );
        expect(billing!.usage.tasksThisMonth.used).toBe(expected);
        expect(billing!.usage.commentsThisMonth.used).toBe(expected);
        expect(billing!.usage.fileUploadsThisMonth.used).toBe(expected);
        for (const feature of features)
          expect((await checkMonthlyUsage(org, feature, 100)).used).toBe(expected);
      }
    }
  });

  it("uses the database clock despite application clock skew and reports an empty next month", async () => {
    fixture.organizationId = "usage-east";
    fixture.instant = "2026-11-30T23:59:59.999Z";
    await incrementMonthlyUsage("usage-east", "tasks_created");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2040-06-15T12:00:00Z"));
    const previous = await getBillingContextForUser("fixture-user");
    expect(previous!.usage.tasksThisMonth.used).toBe(1);
    expect((await checkMonthlyUsage("usage-east", "tasks_created", 100)).used).toBe(1);
    fixture.instant = "2026-12-01T00:00:00Z";
    const billing = await getBillingContextForUser("fixture-user");
    expect(billing!.usage.tasksThisMonth.used).toBe(0);
    expect((await checkMonthlyUsage("usage-east", "tasks_created", 100)).used).toBe(0);
  });

  it.each(["UTC", "Asia/Kolkata", "America/Los_Angeles"])(
    "canonical periods ignore database session timezone %s",
    async (timezone) => {
      const { utcUsageMonth } = await vi.importActual<
        typeof import("@/server/subscription/usage-period")
      >("@/server/subscription/usage-period");
      for (const [instant, start, end] of [
        ["2026-12-01T05:29:59.999+05:30", "2026-11-01", "2026-12-01"],
        ["2026-11-30T16:00:00-08:00", "2026-12-01", "2027-01-01"],
        ["2027-01-01T00:00:00Z", "2027-01-01", "2027-02-01"],
        ["2028-02-29T23:59:59.999Z", "2028-02-01", "2028-03-01"],
        ["2028-03-12T10:00:00Z", "2028-03-01", "2028-04-01"],
      ]) {
        const month = utcUsageMonth(sql`${instant}::timestamptz`);
        const compiled = new PgDialect().sqlToQuery(sql`select
          current_setting('TimeZone') as timezone,
          to_char(${month}, 'YYYY-MM-DD') as start,
          to_char(${month} + interval '1 month', 'YYYY-MM-DD') as "end"`);
        const rows = await rawInTimezone(compiled.sql, compiled.params, timezone);
        expect(rows).toEqual([{ timezone, start, end }]);
      }
    },
  );
});
