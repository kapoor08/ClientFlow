import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { organizations, usageCounters } from "@/db/schema";
import { POST } from "@/app/api/cron/monthly-rollover/route";

const organizationId = `rollover-${randomUUID()}`;
const counterId = randomUUID();
const now = new Date();
const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

beforeAll(async () => {
  vi.stubEnv("CRON_SECRET", "owned-monthly-rollover-fixture");
  await db.insert(organizations).values({
    id: organizationId,
    slug: organizationId,
    name: "Monthly rollover fixture",
  });
  await db.insert(usageCounters).values({
    id: counterId,
    organizationId,
    featureKey: "tasks_per_month",
    periodStart: start,
    periodEnd: end,
    usedValue: 7,
  });
});

afterAll(async () => {
  await db.delete(organizations).where(eq(organizations.id, organizationId));
  vi.unstubAllEnvs();
});

it("retries the real monthly job without duplicating buckets or resetting existing usage", async () => {
  const invoke = () =>
    POST(
      new Request("http://localhost/api/cron/monthly-rollover", {
        method: "POST",
        headers: { Authorization: "Bearer owned-monthly-rollover-fixture" },
      }),
    );
  const first = await invoke();
  expect(first.status).toBe(200);
  const initial = await first.json();
  expect(typeof initial.usageCountersOpened).toBe("number");
  expect(initial.usageCountersOpened).toBeGreaterThanOrEqual(2);
  const second = await invoke();
  expect(second.status).toBe(200);
  expect((await second.json()).usageCountersOpened).toBe(0);
  const rows = await db
    .select()
    .from(usageCounters)
    .where(eq(usageCounters.organizationId, organizationId));
  expect(rows).toHaveLength(3);
  expect(rows.find((row) => row.featureKey === "tasks_per_month")).toMatchObject({
    id: counterId,
    usedValue: 7,
    periodStart: start,
    periodEnd: end,
  });
  expect(
    rows.filter((row) => row.featureKey !== "tasks_per_month").map((row) => row.usedValue),
  ).toEqual([0, 0]);
});
