import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";
import { and, eq } from "drizzle-orm";

import { organizationCurrentSubscriptions, subscriptions, plans } from "@/db/schema";

export function evaluateSubscriptionAccess(
  row: { planCode: string; status: string; trialEndsAt: Date | null },
  now = new Date(),
) {
  const isTrialing = row.status === "trialing";
  const isActive = row.status === "active";
  const deadline = row.trialEndsAt?.getTime();
  const isTrialExpired =
    isTrialing &&
    (deadline === undefined || !Number.isFinite(deadline) || deadline <= now.getTime());
  // Paid status remains provider-authoritative. A local free trial needs a valid future deadline.
  const hasAccess =
    !!row.planCode.trim() &&
    (isActive || (isTrialing && (row.planCode !== "free" || !isTrialExpired)));
  const daysLeftInTrial =
    isTrialing && row.trialEndsAt && !isTrialExpired
      ? Math.ceil((row.trialEndsAt.getTime() - now.getTime()) / 86_400_000)
      : null;
  return { ...row, isTrialing, isActive, isTrialExpired, hasAccess, daysLeftInTrial };
}

export async function getSubscriptionAccessForOrganization(organizationId: string) {
  const tenantDb = dbForTenant(organizationId);
  const [row] = await tenantDb
    .select({
      status: subscriptions.status,
      trialEndsAt: subscriptions.trialEndsAt,
      planCode: plans.code,
    })
    .from(organizationCurrentSubscriptions)
    .innerJoin(
      subscriptions,
      and(
        eq(organizationCurrentSubscriptions.subscriptionId, subscriptions.id),
        eq(organizationCurrentSubscriptions.organizationId, subscriptions.organizationId),
      ),
    )
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(eq(organizationCurrentSubscriptions.organizationId, organizationId))
    .limit(1);
  return row ? evaluateSubscriptionAccess(row) : null;
}
