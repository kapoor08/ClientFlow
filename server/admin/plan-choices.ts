import "server-only";

import { asc } from "drizzle-orm";
import { db } from "@/server/db/client";
import { plans } from "@/db/schema";

export type AdminPlanOption = { value: string; label: string };

/** Filter by stable code; assign by database ID. Retired catalog rows stay searchable. */
export async function getAdminPlanChoices(): Promise<{
  filters: AdminPlanOption[];
  assignments: AdminPlanOption[];
}> {
  const catalog = await db
    .select({ id: plans.id, code: plans.code, name: plans.name, isActive: plans.isActive })
    .from(plans)
    .orderBy(asc(plans.displayOrder), asc(plans.code), asc(plans.id));
  return {
    filters: catalog.map((plan) => ({
      value: plan.code,
      label: `${plan.name} (${plan.code})${plan.isActive ? "" : " — Retired"}`,
    })),
    assignments: catalog
      .filter((plan) => plan.isActive)
      .map((plan) => ({ value: plan.id, label: `${plan.name} (${plan.code})` })),
  };
}
