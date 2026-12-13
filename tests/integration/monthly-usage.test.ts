import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { sql } from "drizzle-orm";
const clock = vi.hoisted(() => ({ now: null as string | null }));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/subscription/usage-period", async () => {
  const actual = await vi.importActual<typeof import("@/server/subscription/usage-period")>(
    "@/server/subscription/usage-period",
  );
  return {
    ...actual,
    utcUsageMonth: () =>
      clock.now ? actual.utcUsageMonth(sql`${clock.now}::timestamptz`) : actual.utcUsageMonth(),
  };
});
import { db, setup, reset, cleanup, raw, table, applyUsageMigration } from "./transaction-harness";
import { usageCounters } from "@/db/schemas/billing";
import { organizations } from "@/db/schemas/access";
import { incrementMonthlyUsage, checkMonthlyUsage } from "@/server/subscription/usage";

beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  clock.now = "2026-11-15T12:00:00Z";
  await reset();
  await db.insert(organizations).values([
    { id: "usage-org", name: "Usage", slug: "usage" },
    { id: "other-org", name: "Other", slug: "other" },
  ]);
});
const rows = () => db.select().from(usageCounters);
const increment = (org = "usage-org", feature = "tasks_created") =>
  incrementMonthlyUsage(org, feature);
const parallel = (count: number, org = "usage-org", feature = "tasks_created") =>
  Promise.all(Array.from({ length: count }, () => increment(org, feature)));
const seed = (usedValue: number) =>
  db.insert(usageCounters).values({
    id: "initial",
    organizationId: "usage-org",
    featureKey: "tasks_created",
    periodStart: new Date("2026-11-01T00:00:00Z"),
    periodEnd: new Date("2026-12-01T00:00:00Z"),
    usedValue,
    createdAt: new Date("2020-01-01T00:00:00Z"),
  });
async function legacyFixture(run: () => Promise<void>) {
  await stripIntegrity();
  try {
    await run();
  } finally {
    await raw(`delete from ${table("usage_counters")}`);
    await stripIntegrity();
    await applyUsageMigration();
  }
}
async function stripIntegrity() {
  await raw(`drop index if exists ${table("usage_counters_org_feature_month_unique")}`);
  for (const name of [
    "usage_counters_month_start_check",
    "usage_counters_month_end_check",
    "usage_counters_nonnegative_check",
  ])
    await raw(`alter table ${table("usage_counters")} drop constraint if exists "${name}"`);
}
describe("CF-030 real PostgreSQL monthly metering", () => {
  it("uses the production database clock when no fixture time is supplied", async () => {
    clock.now = null;
    const actual = await vi.importActual<typeof import("@/server/subscription/usage-period")>(
      "@/server/subscription/usage-period",
    );
    const month = async () =>
      (
        await db
          .select({ value: sql<string>`to_char(${actual.utcUsageMonth()},'YYYY-MM')` })
          .from(organizations)
          .limit(1)
      )[0].value;
    const before = await month();
    await increment();
    const after = await month();
    const [row] = await rows();
    expect([before, after]).toContain(row.periodStart.toISOString().slice(0, 7));
    expect(row.periodStart.toISOString().slice(8)).toBe("01T00:00:00.000Z");
    expect(row.usedValue).toBe(1);
  });
  it("concurrent first increments produce one exact bucket", async () => {
    await parallel(40);
    expect(await rows()).toHaveLength(1);
    expect((await rows())[0]).toMatchObject({
      usedValue: 40,
      periodStart: new Date("2026-11-01T00:00:00Z"),
      periodEnd: new Date("2026-12-01T00:00:00Z"),
    });
    expect((await checkMonthlyUsage("usage-org", "tasks_created", 100)).used).toBe(40);
  });
  it("parallel existing-row increments preserve identity and add every update", async () => {
    await seed(7);
    await parallel(32);
    expect(await rows()).toHaveLength(1);
    expect((await rows())[0]).toMatchObject({
      id: "initial",
      usedValue: 39,
      createdAt: new Date("2020-01-01T00:00:00Z"),
    });
  });
  it("isolates organizations and features while incrementing concurrently", async () => {
    await Promise.all([
      parallel(10),
      parallel(10, "other-org"),
      parallel(10, "usage-org", "files_uploaded"),
      parallel(10, "other-org", "files_uploaded"),
    ]);
    expect(await rows()).toHaveLength(4);
    expect((await rows()).every((row) => row.usedValue === 10)).toBe(true);
  });
  it("reads an absent month as zero without creating a row", async () => {
    expect(await checkMonthlyUsage("usage-org", "tasks_created", 10)).toEqual({
      used: 0,
      limit: 10,
      percent: 0,
      isBlocked: false,
      isWarning: false,
    });
    expect(await rows()).toHaveLength(0);
  });
  it.each([
    [8, 10, 80, false, true],
    [10, 10, 100, true, false],
    [12, 10, 120, true, false],
    [0, 0, 100, true, false],
  ])("reports count %i against limit %i", async (used, limit, percent, blocked, warning) => {
    await seed(used as number);
    expect(await checkMonthlyUsage("usage-org", "tasks_created", limit as number)).toEqual({
      used,
      limit,
      percent,
      isBlocked: blocked,
      isWarning: warning,
    });
  });
  it.each([
    [
      "2026-11-30T23:59:59.999Z",
      "2026-12-01T00:00:00.000Z",
      "2026-11-01",
      "2026-12-01",
      "2027-01-01",
    ],
    [
      "2026-12-31T23:59:59.999Z",
      "2027-01-01T00:00:00.000Z",
      "2026-12-01",
      "2027-01-01",
      "2027-02-01",
    ],
    [
      "2028-02-29T23:59:59.999Z",
      "2028-03-01T00:00:00.000Z",
      "2028-02-01",
      "2028-03-01",
      "2028-04-01",
    ],
  ])(
    "splits concurrent increments across UTC boundary %s",
    async (before, after, start, next, end) => {
      clock.now = before;
      const first = parallel(12);
      clock.now = after;
      const second = parallel(17);
      await Promise.all([first, second]);
      const all = (await rows()).sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime());
      expect(all).toHaveLength(2);
      expect(all[0]).toMatchObject({
        usedValue: 12,
        periodStart: new Date(`${start}T00:00:00Z`),
        periodEnd: new Date(`${next}T00:00:00Z`),
      });
      expect(all[1]).toMatchObject({
        usedValue: 17,
        periodStart: new Date(`${next}T00:00:00Z`),
        periodEnd: new Date(`${end}T00:00:00Z`),
      });
      expect((await checkMonthlyUsage("usage-org", "tasks_created", 100)).used).toBe(17);
      clock.now = before;
      expect((await checkMonthlyUsage("usage-org", "tasks_created", 100)).used).toBe(12);
    },
  );
  it("equivalent instants with different UTC offsets share one UTC month", async () => {
    clock.now = "2026-12-01T05:30:00+05:30";
    await increment();
    clock.now = "2026-11-30T19:00:00-05:00";
    await increment();
    expect(await rows()).toHaveLength(1);
    expect((await rows())[0]).toMatchObject({
      usedValue: 2,
      periodStart: new Date("2026-12-01T00:00:00Z"),
    });
  });
  it.each(["negative", "start", "end"])(
    "rejects invalid %s buckets at the database boundary",
    async (invalid) => {
      await expect(
        db.insert(usageCounters).values({
          id: "invalid",
          organizationId: "usage-org",
          featureKey: "tasks_created",
          periodStart: new Date(
            invalid === "start" ? "2026-11-02T00:00:00Z" : "2026-11-01T00:00:00Z",
          ),
          periodEnd: new Date(
            invalid === "end" ? "2026-11-30T23:59:59.999Z" : "2026-12-01T00:00:00Z",
          ),
          usedValue: invalid === "negative" ? -1 : 1,
        }),
      ).rejects.toThrow();
      expect(await rows()).toHaveLength(0);
    },
  );
  it("does not create usage for an unknown organization", async () => {
    await expect(increment("missing-org")).rejects.toThrow();
    expect(await rows()).toHaveLength(0);
  });
  it("integer overflow fails without wrapping or changing the prior count", async () => {
    await seed(2147483647);
    await expect(increment()).rejects.toThrow();
    expect((await rows())[0].usedValue).toBe(2147483647);
  });
  it("migration rejects duplicate legacy buckets without guessing or merging counts", async () => {
    await legacyFixture(async () => {
      await seed(3);
      const [initial] = await rows();
      await db.insert(usageCounters).values({ ...initial, id: "duplicate", usedValue: 5 });
      await expect(applyUsageMigration()).rejects.toThrow("reconcile duplicate usage buckets");
      expect((await rows()).map((row) => row.usedValue).sort()).toEqual([3, 5]);
    });
  });
  it("migration normalizes an exact legacy inclusive UTC end without altering usage", async () => {
    await legacyFixture(async () => {
      await seed(48);
      await raw(
        `update ${table("usage_counters")} set period_end=timestamp '2026-11-30 23:59:59.999'`,
      );
      await applyUsageMigration();
      expect((await rows())[0]).toMatchObject({
        id: "initial",
        usedValue: 48,
        periodEnd: new Date("2026-12-01T00:00:00Z"),
        createdAt: new Date("2020-01-01T00:00:00Z"),
      });
    });
  });
  it("migration rejects timezone-shifted legacy buckets rather than reassigning their month", async () => {
    await legacyFixture(async () => {
      await seed(9);
      await raw(
        `update ${table("usage_counters")} set period_start=timestamp '2026-10-31 18:30:00',period_end=timestamp '2026-11-30 18:29:59.999'`,
      );
      await expect(applyUsageMigration()).rejects.toThrow("reconcile noncanonical usage periods");
      expect((await rows())[0].usedValue).toBe(9);
    });
  });
});
