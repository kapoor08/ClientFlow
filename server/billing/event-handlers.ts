import type { BillingEventPlan } from "./event-plan";
import { stageProviderInvoice } from "./provider-invoice";
import { DeferredBillingEvent } from "./event-ordering";
import "server-only";

import type Stripe from "stripe";
import { and, count, eq, or, sql } from "drizzle-orm";
import { stripe, withStripeBreaker } from "@/server/third-party/stripe";
import { db } from "@/server/db/client";
import {
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
  organizations,
  organizationMemberships,
  roles,
  invoices,
} from "@/db/schema";
import { user } from "@/db/auth-schema";

import {
  getSubscriptionPeriod,
  getSubscriptionIdFromInvoice,
  resolveSubscriptionChangeType,
} from "@/server/billing/webhook-helpers";
import { logger } from "@/server/observability/logger";
import { orgDistinctId } from "@/lib/analytics/server";
import { FUNNEL_EVENTS } from "@/lib/analytics/events";
import {
  calculateGstFromGross,
  gstStateCodeFromGstin,
  SAAS_HSN_SAC_CODE,
} from "@/lib/billing/india-gst";

function createId() {
  return crypto.randomUUID();
}

async function getOrgBillingContext(orgId: string) {
  const [org, ownerMembership] = await Promise.all([
    db
      .select({ id: organizations.id, name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1),
    db
      .select({ userId: organizationMemberships.userId, name: user.name, email: user.email })
      .from(organizationMemberships)
      .innerJoin(user, eq(organizationMemberships.userId, user.id))
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(eq(organizationMemberships.organizationId, orgId))
      .limit(1),
  ]);

  const orgData = org[0];
  const owner = ownerMembership[0];
  if (!orgData || !owner?.email) return null;

  return {
    org: { id: orgData.id, name: orgData.name },
    owner: { id: owner.userId, name: owner.name ?? "Account owner", email: owner.email },
  };
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session, work: BillingEventPlan) {
  const subscriptionId =
    typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
  if (!subscriptionId) throw new DeferredBillingEvent();
  const current = await withStripeBreaker("subscriptions.retrieve", () =>
    stripe.subscriptions.retrieve(subscriptionId),
  );
  if (
    current.id !== subscriptionId ||
    (session.metadata?.organizationId &&
      current.metadata?.organizationId &&
      session.metadata.organizationId !== current.metadata.organizationId)
  )
    throw new Error("Incompatible subscription identity.");
  await upsertSubscriptionFromStripe(current, work);
}

async function upsertSubscriptionFromStripe(
  stripeSub: Stripe.Subscription,
  work: BillingEventPlan,
) {
  const [existing] = await db
    .select({
      id: subscriptions.id,
      organizationId: subscriptions.organizationId,
      planId: subscriptions.planId,
    })
    .from(subscriptions)
    .where(eq(subscriptions.stripeSubscriptionId, stripeSub.id))
    .limit(1);
  if (
    existing &&
    stripeSub.metadata?.organizationId &&
    existing.organizationId !== stripeSub.metadata.organizationId
  )
    throw new Error("Incompatible subscription ownership.");
  const organizationId = existing?.organizationId ?? stripeSub.metadata?.organizationId;
  if (!organizationId) throw new DeferredBillingEvent();
  const priceId = stripeSub.items.data[0]?.price?.id;
  const [plan] = await db
    .select({ id: plans.id })
    .from(plans)
    .where(
      priceId
        ? or(eq(plans.stripeMonthlyPriceId, priceId), eq(plans.stripeYearlyPriceId, priceId))
        : eq(plans.code, stripeSub.metadata?.planCode ?? ""),
    )
    .limit(1);
  if (!plan) throw new DeferredBillingEvent();
  const { periodStart, periodEnd, trialEnd } = getSubscriptionPeriod(stripeSub);
  const subscriptionId = existing?.id ?? createId();
  const startedAt = new Date(stripeSub.start_date * 1000);
  const values = {
    organizationId,
    planId: plan.id,
    status: stripeSub.status,
    billingCycle: stripeSub.items.data[0]?.plan.interval ?? "month",
    startedAt,
    currentPeriodStart: periodStart ? new Date(periodStart * 1000) : null,
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : null,
    cancelAtPeriodEnd: stripeSub.cancel_at_period_end,
    canceledAt: stripeSub.canceled_at ? new Date(stripeSub.canceled_at * 1000) : null,
    endedAt: stripeSub.ended_at ? new Date(stripeSub.ended_at * 1000) : null,
    trialEndsAt: trialEnd ? new Date(trialEnd * 1000) : null,
    stripeCustomerId:
      typeof stripeSub.customer === "string"
        ? stripeSub.customer
        : (stripeSub.customer?.id ?? null),
    stripeSubscriptionId: stripeSub.id,
  };
  // Serialize provider updates to this organization's current link. This is a
  // separate batch statement: after waiting, later statements get a fresh
  // READ COMMITTED snapshot of any competing subscription and link commit.
  work.queries.push(
    db.execute(
      sql`select ${organizations.id} from ${organizations} where ${organizations.id} = ${organizationId} for update`,
    ),
  );
  work.queries.push(
    existing
      ? db
          .update(subscriptions)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(subscriptions.id, subscriptionId))
      : db.insert(subscriptions).values({ id: subscriptionId, ...values }),
  );
  // A delayed older subscription must not replace a newer current subscription.
  work.queries.push(
    db
      .insert(organizationCurrentSubscriptions)
      .values({ id: createId(), organizationId, subscriptionId })
      .onConflictDoUpdate({
        target: organizationCurrentSubscriptions.organizationId,
        set: { subscriptionId, updatedAt: new Date() },
        // Explicit outer identifiers avoid Drizzle binding an unqualified id
        // inside this correlated subquery instead of the existing link's value.
        setWhere: sql`exists (select 1 from ${subscriptions} as prior where prior.id = ${sql.identifier("organization_current_subscriptions")}.${sql.identifier("subscription_id")}
        and (prior.stripe_subscription_id is null or coalesce(prior.started_at, timestamp 'epoch') <= ${startedAt.toISOString()}::timestamp))`,
      }),
  );
  return { id: subscriptionId, organizationId, planId: plan.id };
}

async function handleSubscriptionCreated(stripeSub: Stripe.Subscription, work: BillingEventPlan) {
  const result = await upsertSubscriptionFromStripe(stripeSub, work);
  if (!result) return;

  try {
    const [ctx, planRows] = await Promise.all([
      getOrgBillingContext(result.organizationId),
      db.select({ name: plans.name }).from(plans).where(eq(plans.id, result.planId)).limit(1),
    ]);
    if (ctx) {
      const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
      const planName = planRows?.[0]?.name ?? "Your plan";
      work.effects.push({
        kind: "subscription_changed",
        input: {
          owner: ctx.owner,
          org: ctx.org,
          changeType: "upgraded",
          oldPlan: "-",
          newPlan: planName,
          billingUrl: `${appUrl}/settings/billing`,
        },
      });
    }
  } catch (err) {
    logger.error("webhook.subscription_created.welcome_email_failed", err, {
      organizationId: result.organizationId,
    });

    throw err;
  }
}

async function handleSubscriptionUpdated(stripeSub: Stripe.Subscription, work: BillingEventPlan) {
  const stripeSubscriptionId = stripeSub.id;

  const [existingSub] = await db
    .select({
      id: subscriptions.id,
      organizationId: subscriptions.organizationId,
      cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
      planId: subscriptions.planId,
    })
    .from(subscriptions)
    .where(eq(subscriptions.stripeSubscriptionId, stripeSubscriptionId))
    .limit(1);

  if (!existingSub) {
    await upsertSubscriptionFromStripe(stripeSub, work);
    return;
  }

  // Activation funnel: detect plan change. We compare the Stripe price ID on
  // the new subscription items against the price IDs registered to the plan
  // we currently have stored. Anything not in {stored monthly, stored yearly}
  // means the customer moved to a different plan.
  const newPriceId = stripeSub.items.data[0]?.price?.id ?? null;
  if (newPriceId && existingSub.organizationId) {
    try {
      const [storedPlan] = await db
        .select({
          code: plans.code,
          stripeMonthlyPriceId: plans.stripeMonthlyPriceId,
          stripeYearlyPriceId: plans.stripeYearlyPriceId,
        })
        .from(plans)
        .where(eq(plans.id, existingSub.planId))
        .limit(1);
      const isSamePlan =
        storedPlan?.stripeMonthlyPriceId === newPriceId ||
        storedPlan?.stripeYearlyPriceId === newPriceId;
      if (storedPlan && !isSamePlan) {
        const [newPlan] = await db
          .select({ code: plans.code })
          .from(plans)
          .where(
            or(
              eq(plans.stripeMonthlyPriceId, newPriceId),
              eq(plans.stripeYearlyPriceId, newPriceId),
            ),
          )
          .limit(1);
        work.effects.push({
          kind: "analytics",
          input: {
            distinctId: orgDistinctId(existingSub.organizationId),
            event: FUNNEL_EVENTS.planUpgraded,
            properties: {
              organizationId: existingSub.organizationId,
              fromPlanCode: storedPlan.code,
              toPlanCode: newPlan?.code ?? "unknown",
              stripePriceId: newPriceId,
            },
          },
        });
      }
    } catch (err) {
      logger.warn("webhook.subscription_updated.plan_change_check_failed", {
        organizationId: existingSub.organizationId,
        reason: err instanceof Error ? err.message : String(err),
      });

      throw err;
    }
  }

  await upsertSubscriptionFromStripe(stripeSub, work);

  if (existingSub.organizationId) {
    const changeType = resolveSubscriptionChangeType(
      { cancelAtPeriodEnd: existingSub.cancelAtPeriodEnd },
      { cancel_at_period_end: stripeSub.cancel_at_period_end },
    );

    try {
      const [ctx, planRows] = await Promise.all([
        getOrgBillingContext(existingSub.organizationId),
        db
          .select({ name: plans.name })
          .from(plans)
          .where(eq(plans.id, existingSub.planId))
          .limit(1),
      ]);
      if (ctx) {
        const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
        work.effects.push({
          kind: "subscription_changed",
          input: {
            owner: ctx.owner,
            org: ctx.org,
            changeType,
            oldPlan: planRows?.[0]?.name ?? "Current plan",
            newPlan: planRows?.[0]?.name ?? "Current plan",
            billingUrl: `${appUrl}/settings/billing`,
          },
        });
      }
    } catch (err) {
      logger.error("webhook.subscription_updated.email_trigger_failed", err, {
        stripeSubscriptionId,
        organizationId: existingSub.organizationId,
      });

      throw err;
    }
  }
}

async function handleSubscriptionDeleted(stripeSub: Stripe.Subscription, work: BillingEventPlan) {
  await upsertSubscriptionFromStripe(stripeSub, work);
}

async function handleInvoicePaid(stripeInvoice: Stripe.Invoice, work: BillingEventPlan) {
  const stripeSubscriptionId = getSubscriptionIdFromInvoice(stripeInvoice);
  if (!stripeSubscriptionId) return;

  const [sub] = await db
    .select({ id: subscriptions.id, organizationId: subscriptions.organizationId })
    .from(subscriptions)
    .where(eq(subscriptions.stripeSubscriptionId, stripeSubscriptionId))
    .limit(1);

  if (!sub) throw new DeferredBillingEvent();

  const paidAt = stripeInvoice.status_transitions?.paid_at
    ? new Date(stripeInvoice.status_transitions.paid_at * 1000)
    : new Date();

  // India GST snapshot. Computed only when:
  //   - The platform's GST state code is configured (PLATFORM_GST_STATE_CODE).
  //   - The org has a GSTIN on file (B2B invoice with input-credit needs).
  //   - The currency is INR (we don't apply GST to non-INR transactions).
  // Stripe charges the gross amount (no Stripe Tax integration here), so we
  // back the subtotal + tax components out of `amount_paid`.
  const platformGstState = process.env.PLATFORM_GST_STATE_CODE ?? null;
  let gstSnapshot: {
    subtotalCents: number;
    taxBreakdown: {
      regime: "intra_state" | "inter_state" | "exempt";
      cgstCents: number;
      sgstCents: number;
      igstCents: number;
      totalTaxCents: number;
    };
    gstinAtInvoice: string | null;
    hsnSacCode: string;
  } | null = null;

  if (platformGstState && stripeInvoice.currency.toUpperCase() === "INR") {
    const [orgRow] = await db
      .select({ gstin: organizations.gstin, gstStateCode: organizations.gstStateCode })
      .from(organizations)
      .where(eq(organizations.id, sub.organizationId))
      .limit(1);
    const gstin = orgRow?.gstin ?? null;
    const buyerStateCode = orgRow?.gstStateCode ?? (gstin ? gstStateCodeFromGstin(gstin) : null);
    if (gstin) {
      const breakdown = calculateGstFromGross({
        grossCents: stripeInvoice.amount_paid,
        sellerStateCode: platformGstState,
        buyerStateCode,
      });
      gstSnapshot = {
        subtotalCents: breakdown.subtotalCents,
        taxBreakdown: {
          regime: breakdown.regime,
          cgstCents: breakdown.cgstCents,
          sgstCents: breakdown.sgstCents,
          igstCents: breakdown.igstCents,
          totalTaxCents: breakdown.totalTaxCents,
        },
        gstinAtInvoice: gstin,
        hsnSacCode: SAAS_HSN_SAC_CODE,
      };
    }
  }

  const [existing] = await db
    .select({ id: invoices.id, status: invoices.status })
    .from(invoices)
    .where(eq(invoices.externalInvoiceId, stripeInvoice.id))
    .limit(1);

  stageProviderInvoice(work, {
    id: createId(),
    organizationId: sub.organizationId,
    subscriptionId: sub.id,
    externalInvoiceId: stripeInvoice.id,
    number: stripeInvoice.number ?? stripeInvoice.id,
    status: "paid",
    amountDueCents: stripeInvoice.amount_due,
    amountPaidCents: stripeInvoice.amount_paid,
    currencyCode: stripeInvoice.currency.toUpperCase(),
    invoiceUrl: stripeInvoice.hosted_invoice_url ?? null,
    dueAt: stripeInvoice.due_date ? new Date(stripeInvoice.due_date * 1000) : null,
    paidAt,
    ...(gstSnapshot
      ? {
          subtotalCents: gstSnapshot.subtotalCents,
          taxBreakdown: gstSnapshot.taxBreakdown,
          gstinAtInvoice: gstSnapshot.gstinAtInvoice,
          hsnSacCode: gstSnapshot.hsnSacCode,
        }
      : {}),
  });

  if (existing && ["paid", "refunded", "partially_refunded"].includes(existing.status)) return;

  // Activation funnel: first paid invoice for this org.
  try {
    const [{ value: paidCount } = { value: 0 }] = await db
      .select({ value: count() })
      .from(invoices)
      .where(and(eq(invoices.organizationId, sub.organizationId), eq(invoices.status, "paid")));
    if (paidCount + (existing?.status === "paid" ? 0 : 1) === 1) {
      work.effects.push({
        kind: "analytics",
        input: {
          distinctId: orgDistinctId(sub.organizationId),
          event: FUNNEL_EVENTS.firstInvoicePaid,
          properties: {
            organizationId: sub.organizationId,
            amountPaidCents: stripeInvoice.amount_paid,
            currency: stripeInvoice.currency,
          },
        },
      });
    }
  } catch (err) {
    logger.warn("webhook.invoice_paid.first_invoice_check_failed", {
      organizationId: sub.organizationId,
      reason: err instanceof Error ? err.message : String(err),
    });

    throw err;
  }

  try {
    work.effects.push({
      kind: "webhook",
      organizationId: sub.organizationId,
      event: "invoice.paid",
      payload: {
        externalInvoiceId: stripeInvoice.id,
        amountPaid: stripeInvoice.amount_paid,
        currency: stripeInvoice.currency,
      },
    });
  } catch (err) {
    logger.error("webhook.invoice_paid.dispatch_failed", err, {
      organizationId: sub.organizationId,
      externalInvoiceId: stripeInvoice.id,
    });

    throw err;
  }

  try {
    const ctx = await getOrgBillingContext(sub.organizationId);
    if (ctx) {
      const amountFormatted = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: stripeInvoice.currency.toUpperCase(),
      }).format(stripeInvoice.amount_paid / 100);
      work.effects.push({
        kind: "invoice_available",
        input: {
          owner: ctx.owner,
          org: ctx.org,
          invoice: {
            number: stripeInvoice.number ?? stripeInvoice.id,
            amountDue: amountFormatted,
            dueDate: stripeInvoice.due_date
              ? new Date(stripeInvoice.due_date * 1000).toLocaleDateString("en-US", {
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                })
              : "-",
          },
          invoiceUrl: stripeInvoice.hosted_invoice_url ?? "",
        },
      });
    }
  } catch (err) {
    logger.error("webhook.invoice_paid.email_trigger_failed", err, {
      organizationId: sub.organizationId,
      externalInvoiceId: stripeInvoice.id,
    });

    throw err;
  }
}

async function handleInvoicePaymentFailed(stripeInvoice: Stripe.Invoice, work: BillingEventPlan) {
  const stripeSubscriptionId = getSubscriptionIdFromInvoice(stripeInvoice);
  if (!stripeSubscriptionId) return;

  const [sub] = await db
    .select({ id: subscriptions.id, organizationId: subscriptions.organizationId })
    .from(subscriptions)
    .where(eq(subscriptions.stripeSubscriptionId, stripeSubscriptionId))
    .limit(1);

  if (!sub) throw new DeferredBillingEvent();

  const [existing] = await db
    .select({ status: invoices.status })
    .from(invoices)
    .where(eq(invoices.externalInvoiceId, stripeInvoice.id))
    .limit(1);

  stageProviderInvoice(work, {
    id: createId(),
    organizationId: sub.organizationId,
    subscriptionId: sub.id,
    externalInvoiceId: stripeInvoice.id,
    number: stripeInvoice.number ?? stripeInvoice.id,
    status: "payment_failed",
    amountDueCents: stripeInvoice.amount_due,
    amountPaidCents: 0,
    currencyCode: stripeInvoice.currency.toUpperCase(),
    invoiceUrl: stripeInvoice.hosted_invoice_url ?? null,
    dueAt: stripeInvoice.due_date ? new Date(stripeInvoice.due_date * 1000) : null,
  });

  if (existing && ["paid", "refunded", "partially_refunded"].includes(existing.status)) return;

  try {
    const ctx = await getOrgBillingContext(sub.organizationId);
    if (ctx) {
      const amountFormatted = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: stripeInvoice.currency.toUpperCase(),
      }).format(stripeInvoice.amount_due / 100);
      const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
      work.effects.push({
        kind: "payment_failed",
        input: {
          owner: ctx.owner,
          org: ctx.org,
          invoice: {
            number: stripeInvoice.number ?? stripeInvoice.id,
            amountDue: amountFormatted,
            dueDate: stripeInvoice.due_date
              ? new Date(stripeInvoice.due_date * 1000).toLocaleDateString("en-US", {
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                })
              : "-",
          },
          failureReason: "Your card was declined.",
          retryUrl: `${appUrl}/settings/billing`,
        },
      });
    }
  } catch (err) {
    logger.error("webhook.invoice_payment_failed.email_trigger_failed", err, {
      organizationId: sub.organizationId,
      externalInvoiceId: stripeInvoice.id,
    });

    throw err;
  }
}

async function handleChargeRefunded(charge: Stripe.Charge, work: BillingEventPlan) {
  // Newer Stripe SDK types narrow `charge.invoice` away from this Charge
  // type - it's still on the API payload, so we read through a typed lens.
  const invoiceField = (
    charge as unknown as {
      invoice?: string | { id?: string } | null;
    }
  ).invoice;
  const externalInvoiceId =
    typeof invoiceField === "string" ? invoiceField : (invoiceField?.id ?? null);

  if (!externalInvoiceId) {
    logger.warn("webhook.charge_refunded.no_invoice", { chargeId: charge.id });
    return;
  }

  const [inv] = await db
    .select({
      id: invoices.id,
      organizationId: invoices.organizationId,
      currencyCode: invoices.currencyCode,
      number: invoices.number,
      isManual: invoices.isManual,
      amountRefundedCents: invoices.amountRefundedCents,
    })
    .from(invoices)
    .where(eq(invoices.externalInvoiceId, externalInvoiceId))
    .limit(1);

  if (!inv || inv.isManual) {
    logger.warn("webhook.charge_refunded.invoice_not_found", { externalInvoiceId });
    throw new DeferredBillingEvent();
  }

  const refundedAmount = charge.amount_refunded ?? 0;
  if (refundedAmount <= inv.amountRefundedCents) return;
  const fullyRefunded = refundedAmount >= (charge.amount ?? 0);
  const reason = charge.refunds?.data?.[0]?.reason ?? charge.failure_message ?? null;

  work.queries.push(
    db
      .update(invoices)
      .set({
        status: sql`case when ${invoices.status} = 'refunded' or ${fullyRefunded} then 'refunded' else 'partially_refunded' end`,
        amountRefundedCents: sql`greatest(${invoices.amountRefundedCents}, ${refundedAmount})`,
        refundedAt: sql`case when ${refundedAmount} >= ${invoices.amountRefundedCents} then ${new Date()} else ${invoices.refundedAt} end`,
        refundReason: sql`case when ${refundedAmount} >= ${invoices.amountRefundedCents} then ${reason} else ${invoices.refundReason} end`,
        updatedAt: new Date(),
      })
      .where(and(eq(invoices.id, inv.id), eq(invoices.isManual, false))),
  );

  try {
    work.effects.push({
      kind: "webhook",
      organizationId: inv.organizationId,
      event: "invoice.refunded",
      payload: {
        externalInvoiceId,
        invoiceNumber: inv.number ?? externalInvoiceId,
        amountRefunded: refundedAmount,
        currency: charge.currency,
        fullyRefunded,
        reason,
      },
    });
  } catch (err) {
    logger.error("webhook.charge_refunded.dispatch_failed", err, {
      organizationId: inv.organizationId,
      externalInvoiceId,
    });

    throw err;
  }
}

/**
 * Prepare reads and unexecuted billing writes/effects. Only the fenced event
 * processor may commit this plan; preparation performs no billing mutations
 * or notification dispatch. Unsupported events produce an intentional no-op.
 */
export async function prepareBillingEvent(event: Stripe.Event): Promise<BillingEventPlan> {
  const work: BillingEventPlan = { queries: [], effects: [] };
  let currentSubscription: Stripe.Subscription | undefined;
  if (
    [
      "customer.subscription.created",
      "customer.subscription.updated",
      "customer.subscription.deleted",
    ].includes(event.type)
  ) {
    const supplied = event.data.object as Stripe.Subscription;
    const current = await withStripeBreaker("subscriptions.retrieve", () =>
      stripe.subscriptions.retrieve(supplied.id),
    );
    if (current.id !== supplied.id) throw new Error("Incompatible subscription identity.");
    if (current.status === "canceled" || current.status === "incomplete_expired") {
      await handleSubscriptionDeleted(current, work);
      return work;
    }
    if (event.type === "customer.subscription.deleted") throw new DeferredBillingEvent();
    currentSubscription = current;
  }
  switch (event.type) {
    case "checkout.session.completed":
      await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session, work);
      break;
    case "customer.subscription.created":
      await handleSubscriptionCreated(
        currentSubscription ?? (event.data.object as Stripe.Subscription),
        work,
      );
      break;
    case "customer.subscription.updated":
      await handleSubscriptionUpdated(
        currentSubscription ?? (event.data.object as Stripe.Subscription),
        work,
      );
      break;
    case "customer.subscription.deleted":
      await handleSubscriptionDeleted(
        currentSubscription ?? (event.data.object as Stripe.Subscription),
        work,
      );
      break;
    case "invoice.paid":
      await handleInvoicePaid(event.data.object as Stripe.Invoice, work);
      break;
    case "invoice.payment_failed":
      await handleInvoicePaymentFailed(event.data.object as Stripe.Invoice, work);
      break;
    case "charge.refunded":
      await handleChargeRefunded(event.data.object as Stripe.Charge, work);
      break;
  }
  return work;
}
