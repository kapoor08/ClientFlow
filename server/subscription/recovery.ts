import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { dbForTenant } from "@/server/db/tenant-db";
import { plans, subscriptions, organizationCurrentSubscriptions, organizations } from "@/db/schema";
import { evaluateSubscriptionAccess } from "./access";
import { DomainError } from "@/server/domain-errors";

export async function getBillingRecovery(organizationId: string) {
  const db = dbForTenant(organizationId);
  const [history, current, free] = await Promise.all([
    db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, organizationId))
      .limit(1),
    db
      .select({
        status: subscriptions.status,
        planCode: plans.code,
        trialEndsAt: subscriptions.trialEndsAt,
        stripeSubscriptionId: subscriptions.stripeSubscriptionId,
      })
      .from(organizationCurrentSubscriptions)
      .innerJoin(
        subscriptions,
        and(
          eq(organizationCurrentSubscriptions.subscriptionId, subscriptions.id),
          eq(subscriptions.organizationId, organizationId),
        ),
      )
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(eq(organizationCurrentSubscriptions.organizationId, organizationId))
      .limit(1),
    db
      .select({ trialDays: plans.trialDays })
      .from(plans)
      .where(and(eq(plans.code, "free"), eq(plans.isActive, true)))
      .limit(1),
  ]);
  const row = current[0];
  const access = row ? evaluateSubscriptionAccess(row) : null;
  const trialDays = free[0] ? (free[0].trialDays ?? 14) : 0;
  const eligible = history.length === 0 && !row && trialDays > 0;
  const providerManaged =
    !!row?.stripeSubscriptionId && !["canceled", "incomplete_expired"].includes(row.status);
  const state = access?.hasAccess
    ? "active"
    : row?.planCode === "free" && row.trialEndsAt
      ? "trial-expired"
      : row?.status === "canceled"
        ? "canceled"
        : providerManaged
          ? "payment-required"
          : history.length
            ? "history"
            : "new";
  return {
    state,
    canStartTrial: eligible,
    trialDays: eligible ? trialDays : null,
    // A local free trial can still upgrade; existing paid/provider subscriptions use Billing.
    canCheckout: (!access?.hasAccess || row?.planCode === "free") && !providerManaged,
  } as const;
}

/** One first trial per workspace. Lock first, then inspect history in a fresh statement snapshot. */
export async function startInitialTrial(organizationId: string) {
  const db = dbForTenant(organizationId);
  const result = await db.batch([
    db.execute(sql`SELECT id FROM ${organizations} WHERE id=${organizationId} FOR UPDATE`),
    db.execute(sql`WITH eligible AS (
      SELECT ${plans.id} AS plan_id, coalesce(${plans.trialDays},14) AS days FROM ${plans}
      WHERE ${plans.code}='free' AND ${plans.isActive}=true AND coalesce(${plans.trialDays},14)>0
        AND NOT EXISTS (SELECT 1 FROM ${subscriptions} WHERE organization_id=${organizationId})
        AND NOT EXISTS (SELECT 1 FROM ${organizationCurrentSubscriptions} WHERE organization_id=${organizationId})
    ), created AS (
      INSERT INTO ${subscriptions} (id,organization_id,plan_id,status,billing_cycle,started_at,current_period_end,trial_ends_at,cancel_at_period_end)
      SELECT gen_random_uuid()::text,${organizationId},plan_id,'trialing','monthly',now() AT TIME ZONE 'UTC',
        (now() AT TIME ZONE 'UTC')+days*interval '1 day',(now() AT TIME ZONE 'UTC')+days*interval '1 day',false FROM eligible RETURNING id
    ) INSERT INTO ${organizationCurrentSubscriptions} (id,organization_id,subscription_id)
      SELECT gen_random_uuid()::text,${organizationId},id FROM created RETURNING subscription_id`),
  ]);
  if (result[1].rows.length) return { ok: true, hasAccess: true };
  // Idempotent retries can succeed only while the original local trial still grants access.
  const [existing] = await db
    .select({
      planCode: plans.code,
      status: subscriptions.status,
      trialEndsAt: subscriptions.trialEndsAt,
    })
    .from(organizationCurrentSubscriptions)
    .innerJoin(
      subscriptions,
      and(
        eq(organizationCurrentSubscriptions.subscriptionId, subscriptions.id),
        eq(subscriptions.organizationId, organizationId),
      ),
    )
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(eq(organizationCurrentSubscriptions.organizationId, organizationId))
    .limit(1);
  if (
    existing?.planCode === "free" &&
    existing.status === "trialing" &&
    evaluateSubscriptionAccess(existing).hasAccess
  )
    return { ok: true, hasAccess: true };
  throw new DomainError(
    "This workspace is not eligible for another free trial. Choose an available paid plan or manage billing.",
    409,
    "TRIAL_INELIGIBLE",
  );
}
