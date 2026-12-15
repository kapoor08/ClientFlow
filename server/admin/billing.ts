import { boundedPaginationOptions } from "@/schemas/pagination";
import { DomainError } from "@/server/domain-errors";
import "server-only";

import { addDays } from "date-fns";
import { randomUUID } from "node:crypto";
import { reportDiagnostic } from "@/server/observability/diagnostics";
import {
  currentSubscriptionScope,
  getCurrentRevenueStats,
  monthlyRevenueCents,
  revenueEligibility,
} from "./revenue";
import { and, count, desc, eq, exists, gte, ilike, isNotNull, sql, type SQL } from "drizzle-orm";
import { billingOperationReasonSchema } from "@/schemas/admin/billing";
import { db } from "@/server/db/client";
import {
  invoices,
  organizations,
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
  platformAdminActions,
} from "@/db/schema";
import { stripe, isStripeConfigured, withStripeBreaker } from "@/server/third-party/stripe";
import { buildPaginationMeta, paginationOffset, type PaginatedResult } from "@/utils/pagination";

type ListAdminSubscriptionsOptions = {
  query?: string;
  page?: number;
  pageSize?: number;
  status?: string;
  plan?: string;
  cycle?: string;
};

export type AdminSubscriptionRow = {
  id: string;
  planId: string;
  organizationId: string;
  status: string;
  cancelAtPeriodEnd: boolean;
  stripeSubscriptionId: string | null;
  billingCycle: string | null;
  currentPeriodEnd: Date | null;
  monthlyPriceCents: number | null;
  yearlyPriceCents: number | null;
  mrrCents: number | null;
  stripeCustomerId: string | null;
  planCode: string;
  planName: string;
  orgName: string;
};

export async function listAdminSubscriptions(
  opts: ListAdminSubscriptionsOptions = {},
): Promise<PaginatedResult<AdminSubscriptionRow>> {
  opts = boundedPaginationOptions(opts, 20);
  const { query, page = 1, pageSize = 20, status, plan, cycle } = opts;

  // ── WHERE conditions ────────────────────────────────────────────────────────
  const conditions = [currentSubscriptionScope];

  if (query?.trim()) {
    conditions.push(ilike(organizations.name, `%${query.trim()}%`));
  }
  if (status) conditions.push(eq(subscriptions.status, status));
  if (plan) conditions.push(eq(plans.code, plan));
  if (cycle) conditions.push(eq(subscriptions.billingCycle, cycle));

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  // Base join for all queries
  const baseFrom = db
    .select({ total: count(subscriptions.id) })
    .from(organizationCurrentSubscriptions)
    .innerJoin(subscriptions, eq(organizationCurrentSubscriptions.subscriptionId, subscriptions.id))
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .innerJoin(
      organizations,
      eq(organizationCurrentSubscriptions.organizationId, organizations.id),
    );

  const [{ total }] = await baseFrom.where(where);
  const pagination = buildPaginationMeta(total, page, pageSize);

  const rows = await db
    .select({
      id: subscriptions.id,
      planId: subscriptions.planId,
      organizationId: organizationCurrentSubscriptions.organizationId,
      status: subscriptions.status,
      cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
      stripeSubscriptionId: subscriptions.stripeSubscriptionId,
      billingCycle: subscriptions.billingCycle,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      monthlyPriceCents: plans.monthlyPriceCents,
      yearlyPriceCents: plans.yearlyPriceCents,
      mrrCents: sql<
        number | null
      >`CASE WHEN ${revenueEligibility} THEN ${monthlyRevenueCents} ELSE NULL END`.mapWith(Number),
      stripeCustomerId: subscriptions.stripeCustomerId,
      planCode: plans.code,
      planName: plans.name,
      orgName: organizations.name,
    })
    .from(organizationCurrentSubscriptions)
    .innerJoin(subscriptions, eq(organizationCurrentSubscriptions.subscriptionId, subscriptions.id))
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .innerJoin(organizations, eq(organizationCurrentSubscriptions.organizationId, organizations.id))
    .where(where)
    .orderBy(desc(subscriptions.updatedAt), desc(subscriptions.id))
    .limit(pagination.pageSize)
    .offset(paginationOffset(pagination.page, pagination.pageSize));

  return { data: rows, pagination };
}

export async function getAdminBillingStats() {
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const [revenue, canceledThisMonth] = await Promise.all([
    getCurrentRevenueStats(),
    db
      .select({ value: count(subscriptions.id) })
      .from(subscriptions)
      .where(and(eq(subscriptions.status, "canceled"), gte(subscriptions.updatedAt, startOfMonth))),
  ]);

  return {
    activeCount: revenue.activeCount,
    trialingCount: revenue.trialingCount,
    canceledThisMonth: canceledThisMonth[0]?.value ?? 0,
    mrrCents: revenue.mrrCents,
    arrCents: revenue.arrCents,
  };
}

export async function getSubscriptionById(subscriptionId: string) {
  const [row] = await db
    .select({
      id: subscriptions.id,
      organizationId: subscriptions.organizationId,
      planId: subscriptions.planId,
      status: subscriptions.status,
      billingCycle: subscriptions.billingCycle,
      trialEndsAt: subscriptions.trialEndsAt,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
      planCode: plans.code,
      planName: plans.name,
      orgName: organizations.name,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .innerJoin(organizations, eq(subscriptions.organizationId, organizations.id))
    .where(eq(subscriptions.id, subscriptionId))
    .limit(1);
  return row ?? null;
}

function validatedReason(reason: string) {
  const parsed = billingOperationReasonSchema.safeParse(reason);
  if (!parsed.success)
    throw DomainError.validation("Provide a reason between 3 and 500 characters.");
  return parsed.data;
}

// A data-modifying CTE commits the subscription and its audit record together.
// The guarded mutation returns no rows for a stale subscription, so no audit is inserted.
async function persistBillingChange(
  mutation: SQL,
  audit: {
    adminUserId: string;
    action: string;
    reason?: string;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
  },
) {
  const result = await db.execute(sql`
    WITH changed AS (${mutation})
    INSERT INTO ${platformAdminActions}
      (id, platform_admin_user_id, action, entity_type, entity_id,
       organization_id, reason, before_snapshot, after_snapshot)
    SELECT gen_random_uuid()::text, ${audit.adminUserId}, ${audit.action},
      'subscription', changed.id, changed.organization_id, ${audit.reason ?? null},
      ${JSON.stringify(audit.before)}::jsonb, ${JSON.stringify(audit.after)}::jsonb
    FROM changed
    RETURNING entity_id
  `);
  if (result.rows.length === 0)
    throw DomainError.conflict("The subscription or plan changed. Refresh billing and try again.");
}

export async function extendTrial(
  subscriptionId: string,
  days: number,
  adminUserId: string,
  reason: string,
) {
  const auditReason = validatedReason(reason);
  if (!Number.isInteger(days) || days < 1 || days > 365)
    throw DomainError.validation("Trial extension must be between 1 and 365 days.");
  const [sub] = await db
    .select({
      trialEndsAt: subscriptions.trialEndsAt,
      organizationId: subscriptions.organizationId,
    })
    .from(subscriptions)
    .where(eq(subscriptions.id, subscriptionId))
    .limit(1);

  if (!sub) throw DomainError.notFound("Subscription not found.");

  const baseDate = sub.trialEndsAt && sub.trialEndsAt > new Date() ? sub.trialEndsAt : new Date();
  const newTrialEnd = addDays(baseDate, days);

  const mutation = db
    .update(subscriptions)
    .set({ trialEndsAt: newTrialEnd, updatedAt: new Date() })
    .where(
      and(
        eq(subscriptions.id, subscriptionId),
        sql`${subscriptions.trialEndsAt} IS NOT DISTINCT FROM ${sub.trialEndsAt?.toISOString() ?? null}::timestamp`,
        exists(
          db
            .select({ id: organizationCurrentSubscriptions.id })
            .from(organizationCurrentSubscriptions)
            .where(
              and(
                eq(organizationCurrentSubscriptions.subscriptionId, subscriptionId),
                eq(organizationCurrentSubscriptions.organizationId, sub.organizationId),
              ),
            ),
        ),
      ),
    )
    .returning({ id: subscriptions.id, organization_id: subscriptions.organizationId });

  await persistBillingChange(mutation.getSQL(), {
    adminUserId,
    action: "extend_trial",
    reason: auditReason,
    before: { trialEndsAt: sub.trialEndsAt?.toISOString() ?? null },
    after: { days, trialEndsAt: newTrialEnd.toISOString(), newTrialEnd: newTrialEnd.toISOString() },
  });

  return newTrialEnd;
}

export async function changeSubscriptionPlan(
  subscriptionId: string,
  newPlanId: string,
  adminUserId: string,
  reason: string,
) {
  const auditReason = validatedReason(reason);
  const [subscription] = await db
    .select({ planId: subscriptions.planId, organizationId: subscriptions.organizationId })
    .from(subscriptions)
    .where(eq(subscriptions.id, subscriptionId))
    .limit(1);
  if (!subscription) throw DomainError.notFound("Subscription not found.");
  if (subscription.planId === newPlanId) throw DomainError.validation("Select a different plan.");

  const [plan] = await db
    .select({ isActive: plans.isActive })
    .from(plans)
    .where(eq(plans.id, newPlanId))
    .limit(1);
  if (!plan) throw DomainError.notFound("Plan not found.");
  if (!plan.isActive)
    throw DomainError.validation("The selected plan is inactive. Select an active plan.");

  const activeTarget = db
    .select({ id: plans.id })
    .from(plans)
    .where(and(eq(plans.id, newPlanId), eq(plans.isActive, true)));
  const currentPointer = db
    .select({ id: organizationCurrentSubscriptions.id })
    .from(organizationCurrentSubscriptions)
    .where(
      and(
        eq(organizationCurrentSubscriptions.subscriptionId, subscriptionId),
        eq(organizationCurrentSubscriptions.organizationId, subscription.organizationId),
      ),
    );
  const mutation = db
    .update(subscriptions)
    .set({ planId: newPlanId, updatedAt: new Date() })
    .where(
      and(
        eq(subscriptions.id, subscriptionId),
        eq(subscriptions.planId, subscription.planId),
        exists(activeTarget),
        exists(currentPointer),
      ),
    )
    .returning({ id: subscriptions.id, organization_id: subscriptions.organizationId });

  await persistBillingChange(mutation.getSQL(), {
    adminUserId,
    action: "change_subscription_plan",
    reason: auditReason,
    before: { planId: subscription.planId },
    after: { planId: newPlanId, newPlanId },
  });
}

export async function setCancelAtPeriodEnd(
  subscriptionId: string,
  value: boolean,
  adminUserId: string,
) {
  if (typeof value !== "boolean") throw DomainError.validation("Choose cancellation or resume.");
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.id, subscriptionId))
    .limit(1);
  if (!sub) throw DomainError.notFound("Subscription not found.");
  const [pointer] = await db
    .select({ id: organizationCurrentSubscriptions.id })
    .from(organizationCurrentSubscriptions)
    .where(
      and(
        eq(organizationCurrentSubscriptions.subscriptionId, subscriptionId),
        eq(organizationCurrentSubscriptions.organizationId, sub.organizationId),
      ),
    )
    .limit(1);
  if (!pointer)
    throw DomainError.conflict("This is no longer the current subscription. Refresh billing.");
  const eligible = ["active", "trialing", "past_due", "unpaid"];
  if (!eligible.includes(sub.status))
    throw DomainError.validation(
      "Only running subscriptions can schedule cancellation or resume renewal.",
    );
  if (!sub.stripeSubscriptionId)
    throw DomainError.validation(
      "This subscription is not linked to Stripe. Cancellation cannot be scheduled here.",
    );
  if (!isStripeConfigured)
    throw DomainError.validation("Stripe is not configured. No cancellation change was made.");

  const provider = await withStripeBreaker("subscriptions.retrieve", () =>
    stripe.subscriptions.retrieve(sub.stripeSubscriptionId!),
  );
  const customerId =
    typeof provider.customer === "string" ? provider.customer : provider.customer.id;
  if (
    provider.id !== sub.stripeSubscriptionId ||
    !sub.stripeCustomerId ||
    customerId !== sub.stripeCustomerId ||
    (provider.metadata.organizationId && provider.metadata.organizationId !== sub.organizationId)
  )
    throw DomainError.conflict(
      "Stripe subscription identity does not match this organization. No change was made.",
    );
  if (!eligible.includes(provider.status))
    throw DomainError.validation("The Stripe subscription is no longer running. Refresh billing.");
  const confirmed =
    provider.cancel_at_period_end === value
      ? provider
      : await withStripeBreaker("subscriptions.update", () =>
          stripe.subscriptions.update(
            sub.stripeSubscriptionId!,
            { cancel_at_period_end: value },
            { idempotencyKey: `admin-cancel-${randomUUID()}` },
          ),
        );
  if (
    confirmed.id !== sub.stripeSubscriptionId ||
    confirmed.cancel_at_period_end !== value ||
    !eligible.includes(confirmed.status)
  )
    throw DomainError.conflict(
      "Stripe did not confirm the requested cancellation state. Refresh billing before trying again.",
    );

  const mutation = db
    .update(subscriptions)
    .set({ cancelAtPeriodEnd: value, updatedAt: new Date() })
    .where(
      and(
        eq(subscriptions.id, subscriptionId),
        eq(subscriptions.status, sub.status),
        eq(subscriptions.stripeSubscriptionId, sub.stripeSubscriptionId),
        eq(subscriptions.cancelAtPeriodEnd, sub.cancelAtPeriodEnd),
        exists(
          db
            .select({ id: organizationCurrentSubscriptions.id })
            .from(organizationCurrentSubscriptions)
            .where(
              and(
                eq(organizationCurrentSubscriptions.id, pointer.id),
                eq(organizationCurrentSubscriptions.subscriptionId, subscriptionId),
                eq(organizationCurrentSubscriptions.organizationId, sub.organizationId),
              ),
            ),
        ),
      ),
    )
    .returning({ id: subscriptions.id, organization_id: subscriptions.organizationId });
  try {
    await persistBillingChange(mutation.getSQL(), {
      adminUserId,
      action: value ? "set_cancel_at_period_end" : "resume_subscription",
      before: { cancelAtPeriodEnd: sub.cancelAtPeriodEnd },
      after: { cancelAtPeriodEnd: value, stripeSubscriptionId: sub.stripeSubscriptionId },
    });
  } catch (error) {
    reportDiagnostic(
      "error",
      "application.server.admin.billing",
      "cancellation_sync_failed",
      error,
    );
    throw DomainError.conflict(
      "Stripe confirmed the change, but local confirmation failed. Refresh billing to reconcile before retrying; do not assume the change failed at Stripe.",
    );
  }
}

// ─── Refunds ─────────────────────────────────────────────────────────────────

export type RefundableInvoiceRow = {
  id: string;
  externalInvoiceId: string | null;
  status: string;
  amountPaidCents: number;
  currencyCode: string | null;
  paidAt: Date | null;
  invoiceUrl: string | null;
};

export async function listRefundableInvoicesForSubscription(
  subscriptionId: string,
): Promise<RefundableInvoiceRow[]> {
  const rows = await db
    .select({
      id: invoices.id,
      externalInvoiceId: invoices.externalInvoiceId,
      status: invoices.status,
      amountPaidCents: invoices.amountPaidCents,
      currencyCode: invoices.currencyCode,
      paidAt: invoices.paidAt,
      invoiceUrl: invoices.invoiceUrl,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.subscriptionId, subscriptionId),
        eq(invoices.status, "paid"),
        isNotNull(invoices.externalInvoiceId),
      ),
    )
    .orderBy(desc(invoices.paidAt))
    .limit(10);

  return rows.map((r) => ({
    ...r,
    amountPaidCents: r.amountPaidCents ?? 0,
  }));
}

export type RefundResult = {
  refundId: string;
  amountCents: number;
  status: string;
};

export async function refundStripeInvoice(
  invoiceId: string,
  adminUserId: string,
  opts: { amountCents?: number; reason?: string } = {},
): Promise<RefundResult> {
  if (!isStripeConfigured) {
    throw new Error("Stripe is not configured - cannot process refunds.");
  }

  const [invoice] = await db
    .select({
      id: invoices.id,
      externalInvoiceId: invoices.externalInvoiceId,
      status: invoices.status,
      amountPaidCents: invoices.amountPaidCents,
      organizationId: invoices.organizationId,
      subscriptionId: invoices.subscriptionId,
    })
    .from(invoices)
    .where(eq(invoices.id, invoiceId))
    .limit(1);

  if (!invoice) throw DomainError.notFound("Invoice not found.");
  if (!invoice.externalInvoiceId) {
    throw DomainError.conflict("Invoice is not synced with Stripe - nothing to refund.");
  }
  if (invoice.status !== "paid") {
    throw DomainError.conflict("Invoice cannot be refunded in its current state.");
  }

  // Fetch the Stripe invoice to get its payment_intent
  const stripeInvoice = await withStripeBreaker("invoices.retrieve", () =>
    stripe.invoices.retrieve(invoice.externalInvoiceId!),
  );
  const inv = stripeInvoice as unknown as Record<string, unknown>;
  const paymentIntentId =
    typeof inv.payment_intent === "string" ? (inv.payment_intent as string) : null;
  const chargeId = typeof inv.charge === "string" ? (inv.charge as string) : null;

  if (!paymentIntentId && !chargeId) {
    throw DomainError.conflict("Stripe invoice has no payment to refund.");
  }

  const reasonEnum =
    opts.reason === "duplicate" ||
    opts.reason === "fraudulent" ||
    opts.reason === "requested_by_customer"
      ? opts.reason
      : "requested_by_customer";

  const refund = await withStripeBreaker("refunds.create", () =>
    stripe.refunds.create({
      ...(paymentIntentId ? { payment_intent: paymentIntentId } : { charge: chargeId! }),
      ...(opts.amountCents != null && opts.amountCents > 0 ? { amount: opts.amountCents } : {}),
      reason: reasonEnum,
      metadata: {
        organizationId: invoice.organizationId,
        internalInvoiceId: invoice.id,
        adminUserId,
      },
    }),
  );

  const refundedCents =
    typeof refund.amount === "number"
      ? refund.amount
      : (opts.amountCents ?? invoice.amountPaidCents ?? 0);
  const isFull = refundedCents >= (invoice.amountPaidCents ?? 0);

  await db
    .update(invoices)
    .set({
      status: isFull ? "refunded" : "partially_refunded",
      updatedAt: new Date(),
    })
    .where(eq(invoices.id, invoiceId));

  await db.insert(platformAdminActions).values({
    id: sql`gen_random_uuid()`,
    platformAdminUserId: adminUserId,
    action: isFull ? "refund_invoice_full" : "refund_invoice_partial",
    entityType: "invoice",
    entityId: invoiceId,
    organizationId: invoice.organizationId,
    afterSnapshot: {
      refundId: refund.id,
      amountCents: refundedCents,
      reason: reasonEnum,
      stripeInvoiceId: invoice.externalInvoiceId,
    },
  });

  return {
    refundId: refund.id,
    amountCents: refundedCents,
    status: refund.status ?? "pending",
  };
}
