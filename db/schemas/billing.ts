import { businessChecks } from "./business-checks";
import { encryptedStripeId } from "./encrypted-stripe-id";
import {
  check,
  boolean,
  bigint,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { organizations } from "./access";
import { clients } from "./work";
import { createdAt, updatedAt } from "./helpers";
import type { InvoiceTaxBreakdown } from "@/lib/billing/manual-invoice-tax";

export const plans = pgTable(
  "plans",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    currencyCode: text("currency_code"),
    monthlyPriceCents: integer("monthly_price_cents"),
    yearlyPriceCents: integer("yearly_price_cents"),
    trialDays: integer("trial_days"),
    maxSeats: integer("max_seats"),
    maxProjects: integer("max_projects"),
    maxClients: integer("max_clients"),
    monthlyApiCallsLimit: integer("monthly_api_calls_limit"),
    displayOrder: integer("display_order").notNull().default(0),
    recommendedBadge: text("recommended_badge"),
    features: jsonb("features").$type<string[]>(),
    stripeProductId: encryptedStripeId("stripe_product_id"),
    stripeMonthlyPriceId: encryptedStripeId("stripe_monthly_price_id"),
    stripeYearlyPriceId: encryptedStripeId("stripe_yearly_price_id"),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [...businessChecks("plans"), uniqueIndex("plans_code_unique").on(table.code)],
);

export const planFeatureLimits = pgTable(
  "plan_feature_limits",
  {
    id: text("id").primaryKey(),
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    featureKey: text("feature_key").notNull(),
    limitValue: integer("limit_value"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    ...businessChecks("plan_feature_limits"),
    uniqueIndex("plan_feature_limits_plan_feature_unique").on(table.planId, table.featureKey),
  ],
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    planId: text("plan_id")
      .notNull()
      .references(() => plans.id),
    status: text("status").notNull(),
    billingCycle: text("billing_cycle"),
    startedAt: timestamp("started_at"),
    currentPeriodStart: timestamp("current_period_start"),
    currentPeriodEnd: timestamp("current_period_end"),
    canceledAt: timestamp("canceled_at"),
    endedAt: timestamp("ended_at"),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").default(false).notNull(),
    trialEndsAt: timestamp("trial_ends_at"),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    paymentMethodExpiryNotifiedAt: timestamp("payment_method_expiry_notified_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    ...businessChecks("subscriptions"),
    uniqueIndex("subscriptions_id_org_unique").on(table.id, table.organizationId),
    index("subscriptions_organization_idx").on(table.organizationId),
    index("subscriptions_stripe_subscription_idx").on(table.stripeSubscriptionId),
  ],
);

export const organizationCurrentSubscriptions = pgTable(
  "organization_current_subscriptions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    subscriptionId: text("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("organization_current_subscriptions_org_unique").on(table.organizationId),
    foreignKey({
      name: "current_subscriptions_subscription_org_fk",
      columns: [table.subscriptionId, table.organizationId],
      foreignColumns: [subscriptions.id, subscriptions.organizationId],
    }),
  ],
);

export type InvoiceLineItem = {
  description: string;
  quantity: number;
  unitPriceCents: number;
};

export const invoices = pgTable(
  "invoices",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    subscriptionId: text("subscription_id").references(() => subscriptions.id),
    externalInvoiceId: text("external_invoice_id"),
    // Manual invoice fields
    clientId: text("client_id"),
    number: text("number"),
    title: text("title"),
    isManual: boolean("is_manual").default(false).notNull(),
    lineItems: jsonb("line_items").$type<InvoiceLineItem[]>(),
    notes: text("notes"),
    sentAt: timestamp("sent_at"),
    status: text("status").notNull(),
    amountDueCents: integer("amount_due_cents"),
    amountPaidCents: integer("amount_paid_cents"),
    currencyCode: text("currency_code"),
    invoiceUrl: text("invoice_url"),
    dueAt: timestamp("due_at"),
    paidAt: timestamp("paid_at"),
    /** Refund tracking - populated from the Stripe `charge.refunded` event. */
    refundedAt: timestamp("refunded_at"),
    amountRefundedCents: integer("amount_refunded_cents").default(0).notNull(),
    refundReason: text("refund_reason"),
    /**
     * Dunning state. dunningStage maps to the index in DUNNING_DAYS
     * ([1, 3, 7, 14] in server/billing/dunning.ts) of the *last* reminder
     * sent. 0 = none sent yet; 4 = all reminders sent.
     */
    dunningStage: integer("dunning_stage").default(0).notNull(),
    lastDunningAt: timestamp("last_dunning_at"),
    /**
     * India GST snapshot. Captured at invoice-creation time so the historical
     * record is reproducible regardless of later org-side edits. `taxBreakdown`
     * holds the {cgst, sgst, igst, regime, totalTax} payload from
     * `lib/billing/india-gst.ts`. `subtotalCents` is the tax-exclusive base.
     */
    subtotalCents: integer("subtotal_cents"),
    taxBreakdown: jsonb("tax_breakdown").$type<InvoiceTaxBreakdown>(),
    gstinAtInvoice: text("gstin_at_invoice"),
    hsnSacCode: text("hsn_sac_code"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    ...businessChecks("invoices"),
    index("invoices_organization_idx").on(table.organizationId),
    index("invoices_subscription_idx").on(table.subscriptionId),
    foreignKey({
      name: "invoices_subscription_org_fk",
      columns: [table.subscriptionId, table.organizationId],
      foreignColumns: [subscriptions.id, subscriptions.organizationId],
    }),
    // Stripe invoice IDs are global in the configured Stripe account. NULL
    // manual invoice identities remain independent under PostgreSQL uniqueness.
    uniqueIndex("invoices_external_invoice_unique").on(table.externalInvoiceId),
    uniqueIndex("invoices_manual_org_number_unique")
      .on(table.organizationId, sql`btrim(${table.number})`)
      .where(sql`${table.isManual} = true`),
    index("invoices_dunning_idx").on(table.status, table.dunningStage),
    index("invoices_client_org_idx").on(table.clientId, table.organizationId),
    foreignKey({
      name: "invoices_client_org_fk",
      columns: [table.clientId, table.organizationId],
      foreignColumns: [clients.id, clients.organizationId],
    }),
  ],
);

export const manualInvoiceCounters = pgTable(
  "manual_invoice_counters",
  {
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organizations.id, { onDelete: "cascade" }),
    lastValue: bigint("last_value", { mode: "bigint" })
      .notNull()
      .default(sql`0`),
    updatedAt: updatedAt(),
  },
  (table) => [check("manual_invoice_counters_nonnegative", sql`${table.lastValue} >= 0`)],
);

/** Number tombstones deliberately have no invoice FK: deleting a draft must
 * never free its identifier. The namespace ends only with its organization.
 */
export const manualInvoiceNumbers = pgTable(
  "manual_invoice_numbers",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    invoiceId: text("invoice_id").notNull(),
    issuedAt: timestamp("issued_at"),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.number] }),
    uniqueIndex("manual_invoice_numbers_invoice_unique").on(table.invoiceId),
  ],
);

export const usageCounters = pgTable(
  "usage_counters",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    featureKey: text("feature_key").notNull(),
    periodStart: timestamp("period_start").notNull(),
    periodEnd: timestamp("period_end").notNull(),
    usedValue: integer("used_value").default(0).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("usage_counters_org_feature_month_unique").on(
      table.organizationId,
      table.featureKey,
      table.periodStart,
    ),
    check(
      "usage_counters_month_start_check",
      sql`${table.periodStart} = date_trunc('month', ${table.periodStart})`,
    ),
    check(
      "usage_counters_month_end_check",
      sql`${table.periodEnd} = ${table.periodStart} + interval '1 month'`,
    ),
    check("usage_counters_nonnegative_check", sql`${table.usedValue} >= 0`),
  ],
);

export const billingWebhookEvents = pgTable(
  "billing_webhook_events",
  {
    id: text("id").primaryKey(),
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    organizationId: text("organization_id").references(() => organizations.id),
    payload: jsonb("payload"),
    receivedAt: timestamp("received_at").defaultNow().notNull(),
    processedAt: timestamp("processed_at"),
    processingError: text("processing_error"),
    processingState: text("processing_state").notNull().default("pending"),
    claimToken: text("claim_token"),
    leaseExpiresAt: timestamp("lease_expires_at"),
    attempts: integer("attempts").notNull().default(0),
  },
  (table) => [
    // Receipt uniqueness; execution ownership additionally requires a fenced lease.
    uniqueIndex("billing_webhook_events_provider_event_unique").on(table.provider, table.eventId),
  ],
);

/** Durable billing effects. Ambiguous dispatches require review, never blind resend. */
export const billingEventEffects = pgTable(
  "billing_event_effects",
  {
    id: text("id").primaryKey(),
    eventRowId: text("event_row_id")
      .notNull()
      .references(() => billingWebhookEvents.id, { onDelete: "cascade" }),
    payload: jsonb("payload").notNull(),
    state: text("state").notNull().default("pending"),
    claimToken: text("claim_token"),
    leaseExpiresAt: timestamp("lease_expires_at"),
    dispatchedAt: timestamp("dispatched_at"),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (table) => [
    index("billing_event_effects_state_idx").on(table.state, table.createdAt),
    index("billing_event_effects_event_idx").on(table.eventRowId),
  ],
);

/** Resource ownership and event watermark survive individual receipt retention. */
export const billingResourceClaims = pgTable("billing_resource_claims", {
  resourceKey: text("resource_key").primaryKey(),
  claimToken: text("claim_token"),
  leaseExpiresAt: timestamp("lease_expires_at"),
  lastEventCreated: bigint("last_event_created", { mode: "number" }),
});

export const apiIdempotencyKeys = pgTable(
  "api_idempotency_keys",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    requestHash: text("request_hash"),
    responseCode: integer("response_code"),
    responseBody: jsonb("response_body"),
    expiresAt: timestamp("expires_at"),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("api_idempotency_keys_org_key_unique").on(table.organizationId, table.key),
  ],
);
