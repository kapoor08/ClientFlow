import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { organizations, organizationCurrentSubscriptions, plans, subscriptions } from "@/db/schema";

// Catalog-price estimates, not cash receipts. Never combine currencies or infer
// missing prices/cycles. Round each annual subscription to cents before summing.
export const currentSubscriptionScope = and(
  isNull(organizations.deletedAt),
  sql`EXISTS (SELECT 1 FROM ${organizationCurrentSubscriptions}
    WHERE ${organizationCurrentSubscriptions.subscriptionId} = ${subscriptions.id}
      AND ${organizationCurrentSubscriptions.organizationId} = ${subscriptions.organizationId})`,
)!;
export const revenueEligibility = sql`(${subscriptions.status} = 'active'
  AND upper(${plans.currencyCode}) = 'USD'
  AND ((${subscriptions.billingCycle} = 'monthly' AND ${plans.monthlyPriceCents} IS NOT NULL)
    OR (${subscriptions.billingCycle} = 'yearly' AND ${plans.yearlyPriceCents} IS NOT NULL)))`;
export const monthlyRevenueCents = sql<number>`CASE WHEN ${revenueEligibility}
  THEN CASE WHEN ${subscriptions.billingCycle} = 'yearly'
    THEN ROUND(${plans.yearlyPriceCents} / 12.0) ELSE ${plans.monthlyPriceCents} END
  ELSE 0 END`;

export async function getCurrentRevenueStats() {
  const [row] = await db
    .select({
      mrrCents: sql`coalesce(sum(${monthlyRevenueCents}), 0)`,
      revenueActiveSubscriptions: sql`count(*) FILTER (WHERE ${revenueEligibility})`,
      activeCount: sql`count(*) FILTER (WHERE ${subscriptions.status} = 'active')`,
      trialingCount: sql`count(*) FILTER (WHERE ${subscriptions.status} = 'trialing')`,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .innerJoin(organizations, eq(subscriptions.organizationId, organizations.id))
    .where(currentSubscriptionScope);
  const mrrCents = Number(row?.mrrCents ?? 0);
  return {
    mrrCents,
    arrCents: mrrCents * 12,
    revenueActiveSubscriptions: Number(row?.revenueActiveSubscriptions ?? 0),
    activeCount: Number(row?.activeCount ?? 0),
    trialingCount: Number(row?.trialingCount ?? 0),
  };
}
