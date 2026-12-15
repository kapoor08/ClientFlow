import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
const actor = vi.hoisted(() => ({ id: "", allowed: true }));
vi.mock("@/server/auth/session", () => ({
  getServerSession: async () => ({ user: { id: actor.id, isPlatformAdmin: actor.allowed } }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import { plans, platformAdminActions, statusComponents } from "@/db/schema";
import { updatePlanAction } from "@/server/actions/admin/plans";
import { updateComponentAction } from "@/server/actions/admin/status-components";
import { componentFormSchema } from "@/schemas/admin/status-components";
const prefix = `po010-${randomUUID()}`;
const id = (suffix: string) => `${prefix}-${suffix}`;
beforeAll(async () => {
  actor.id = id("admin");
  await db.insert(user).values({
    id: actor.id,
    email: `${prefix}@example.invalid`,
    name: "Synthetic admin",
    emailVerified: true,
    isPlatformAdmin: true,
  });
  await db.insert(plans).values({ id: id("plan"), code: id("plan"), name: "Fixture" });
  await db.insert(statusComponents).values({
    id: id("component"),
    slug: id("component"),
    name: "Fixture",
    probeConfig: { kind: "signal", signalKey: "fixture", staleAfterMin: 30 },
  });
});
beforeEach(async () => {
  actor.allowed = true;
  await db
    .update(plans)
    .set({
      monthlyPriceCents: 2900,
      yearlyPriceCents: 29000,
      maxSeats: 5,
      maxProjects: 10,
      maxClients: 20,
      trialDays: 14,
      monthlyApiCallsLimit: 1000,
    })
    .where(eq(plans.id, id("plan")));
  await db
    .update(statusComponents)
    .set({ autoOpenIncidentAfterMin: 5 })
    .where(eq(statusComponents.id, id("component")));
});
afterAll(async () => {
  await db
    .delete(platformAdminActions)
    .where(eq(platformAdminActions.platformAdminUserId, actor.id));
  await db.delete(statusComponents).where(eq(statusComponents.id, id("component")));
  await db.delete(plans).where(inArray(plans.id, [id("plan")]));
  await db.delete(user).where(eq(user.id, actor.id));
});
describe("admin empty numeric persistence", () => {
  it("persists null for cleared optional plan prices and limits", async () => {
    const result = await updatePlanAction(id("plan"), {
      name: "Fixture",
      monthlyPriceCents: "",
      yearlyPriceCents: "",
      trialDays: "",
      maxSeats: "",
      maxProjects: "",
      maxClients: "",
      monthlyApiCallsLimit: "",
    });
    expect(result).toEqual({});
    const [plan] = await db
      .select()
      .from(plans)
      .where(eq(plans.id, id("plan")));
    for (const key of [
      "monthlyPriceCents",
      "yearlyPriceCents",
      "trialDays",
      "maxSeats",
      "maxProjects",
      "maxClients",
      "monthlyApiCallsLimit",
    ] as const)
      expect(plan[key]).toBeNull();
  });
  it("persists explicit zero values without making them null", async () => {
    expect(
      await updatePlanAction(id("plan"), {
        name: "Fixture",
        monthlyPriceCents: 0,
        yearlyPriceCents: 0,
        trialDays: 0,
        monthlyApiCallsLimit: 0,
      }),
    ).toEqual({});
    const [plan] = await db
      .select()
      .from(plans)
      .where(eq(plans.id, id("plan")));
    expect(plan).toMatchObject({
      monthlyPriceCents: 0,
      yearlyPriceCents: 0,
      trialDays: 0,
      monthlyApiCallsLimit: 0,
    });
  });
  it("persists null when automatic incident creation is disabled", async () => {
    const values = componentFormSchema.parse({
      name: "Fixture",
      slug: id("component"),
      probeConfig: { kind: "signal", signalKey: "fixture", staleAfterMin: 30 },
      autoOpenIncidentAfterMin: "",
    });
    expect(await updateComponentAction(id("component"), values)).toEqual({});
    const [component] = await db
      .select()
      .from(statusComponents)
      .where(eq(statusComponents.id, id("component")));
    expect(component.autoOpenIncidentAfterMin).toBeNull();
  });
  it("rejects a blank required order without mutating the plan", async () => {
    expect(
      await updatePlanAction(id("plan"), { name: "Fixture", displayOrder: "" }),
    ).toHaveProperty("error");
    const [plan] = await db
      .select()
      .from(plans)
      .where(eq(plans.id, id("plan")));
    expect(plan.monthlyPriceCents).toBe(2900);
  });
  it("retains the platform-admin permission boundary", async () => {
    actor.allowed = false;
    expect(await updatePlanAction(id("plan"), { name: "Fixture", maxSeats: "" })).toEqual({
      error: "Unauthorized.",
    });
    const [plan] = await db
      .select()
      .from(plans)
      .where(eq(plans.id, id("plan")));
    expect(plan.maxSeats).toBe(5);
  });
});
