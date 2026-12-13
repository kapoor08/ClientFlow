import "server-only";
import type Stripe from "stripe";
import { stripe } from "@/server/third-party/stripe";
import { boundedPaginationOptions } from "@/schemas/pagination";
import { billingHistoryFiltersSchema } from "@/schemas/billing-history";
import { buildPaginationMeta, paginationOffset } from "@/utils/pagination";
import type { BillingInvoiceItem, GetBillingContextOptions } from "@/server/billing";
import type {
  BillingHistoryLimit,
  BillingInvoiceHistory,
} from "@/shared/contracts/billing-history";
import {
  BILLING_HISTORY_MAX_BINDINGS,
  BILLING_HISTORY_MAX_REQUESTS,
  BILLING_HISTORY_PROVIDER_PAGE_SIZE,
  BILLING_HISTORY_TIME_BUDGET_MS,
  BILLING_HISTORY_REQUEST_TIMEOUT_MS,
} from "@/config/billing-history";

type Binding = { stripeCustomerId: string | null; stripeSubscriptionId: string | null };
function reference(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "id" in value && typeof value.id === "string")
    return value.id;
  return null;
}
/** Supports the installed Clover parent shape and historical persisted provider responses. */
function subscriptionId(invoice: Stripe.Invoice): string | null {
  const value = invoice as unknown as {
    parent?: {
      subscription_details?: { subscription?: unknown };
      subscription_item?: { subscription?: unknown };
    };
    subscription?: unknown;
  };
  return (
    reference(value.parent?.subscription_details?.subscription) ??
    reference(value.parent?.subscription_item?.subscription) ??
    reference(value.subscription)
  );
}
function item(invoice: Stripe.Invoice): BillingInvoiceItem {
  return {
    id: invoice.id,
    number: invoice.number ?? null,
    externalInvoiceId: invoice.id,
    status: invoice.status ?? "unknown",
    amountDueCents: invoice.amount_due,
    amountPaidCents: invoice.amount_paid,
    currencyCode: invoice.currency?.toUpperCase() ?? null,
    invoiceUrl: invoice.hosted_invoice_url ?? null,
    invoicePdfUrl: invoice.invoice_pdf ?? null,
    dueAt: invoice.due_date ? new Date(invoice.due_date * 1000) : null,
    paidAt: invoice.status_transitions?.paid_at
      ? new Date(invoice.status_transitions.paid_at * 1000)
      : null,
    createdAt: new Date(invoice.created * 1000),
  };
}

/** A finite provider window, not an auto-paginating full-history materialization.
 * All cursors stay server-side and each customer is visited round-robin.
 */
export async function loadStripeInvoiceWindow(rows: Binding[], input: GetBillingContextOptions) {
  const options = boundedPaginationOptions(input, 10);
  const filters = billingHistoryFiltersSchema.parse(input);
  const started = Date.now(),
    deadline = started + BILLING_HISTORY_TIME_BUDGET_MS;
  const limits = new Set<BillingHistoryLimit>();
  if (rows.length > BILLING_HISTORY_MAX_BINDINGS) limits.add("mapping_limit");
  const customers = new Map<string, Set<string>>();
  for (const row of rows.slice(0, BILLING_HISTORY_MAX_BINDINGS)) {
    const customer = row.stripeCustomerId,
      subscription = row.stripeSubscriptionId;
    if (!customer || !subscription) {
      if (customer || subscription) limits.add("unlinked");
      continue;
    }
    const ids = customers.get(customer) ?? new Set<string>();
    ids.add(subscription);
    customers.set(customer, ids);
  }
  const history: BillingInvoiceHistory = {
    source: "stripe",
    coverage: "partial",
    totalIsExact: false,
    limitations: [],
    requests: 0,
    scanned: 0,
    asOf: new Date(started).toISOString(),
  };
  if (!customers.size) {
    history.source = "database";
    history.limitations = [...limits, "unlinked"];
    return { invoices: null, pagination: null, history };
  }
  const queue = [...customers].map(([customer, subscriptions]) => ({
    customer,
    subscriptions,
    cursor: undefined as string | undefined,
    cursors: new Set<string>(),
  }));
  const collected = new Map<string, Stripe.Invoice>();
  let successfulPages = 0;
  const upper = Math.min(
    Math.floor(started / 1000),
    filters.dateTo ? Math.floor(filters.dateTo.getTime() / 1000) : Infinity,
  );
  // Stripe timestamps have second precision. A future-only or subsecond-empty
  // interval has no records in this read window; never send an inverted range.
  if (filters.dateFrom && Math.ceil(filters.dateFrom.getTime() / 1000) > upper) {
    history.limitations = [...limits];
    history.totalIsExact = !limits.size;
    history.coverage = limits.size ? "partial" : "complete";
    return {
      invoices: [],
      pagination: buildPaginationMeta(0, options.page, options.pageSize),
      history,
    };
  }
  while (queue.length && history.requests < BILLING_HISTORY_MAX_REQUESTS) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      limits.add("time_limit");
      break;
    }
    const scope = queue.shift()!;
    history.requests++;
    try {
      const page = await stripe.invoices.list(
        {
          customer: scope.customer,
          limit: BILLING_HISTORY_PROVIDER_PAGE_SIZE,
          ...(scope.subscriptions.size === 1 ? { subscription: [...scope.subscriptions][0] } : {}),
          ...(scope.cursor ? { starting_after: scope.cursor } : {}),
          ...(filters.status ? { status: filters.status } : {}),
          created: {
            lte: upper,
            ...(filters.dateFrom ? { gte: Math.ceil(filters.dateFrom.getTime() / 1000) } : {}),
          },
        },
        {
          maxNetworkRetries: 0,
          timeout: Math.max(1, Math.min(BILLING_HISTORY_REQUEST_TIMEOUT_MS, remaining)),
        },
      );
      if (
        !Array.isArray(page.data) ||
        page.data.length > BILLING_HISTORY_PROVIDER_PAGE_SIZE ||
        typeof page.has_more !== "boolean"
      ) {
        limits.add("invalid_response");
        continue;
      }
      successfulPages++;
      history.scanned += page.data.length;
      for (const invoice of page.data) {
        if (
          !invoice ||
          typeof invoice.id !== "string" ||
          !invoice.id ||
          invoice.id.length > 255 ||
          !Number.isSafeInteger(invoice.created) ||
          invoice.created < 0
        ) {
          limits.add("invalid_response");
          continue;
        }
        if (reference(invoice.customer) !== scope.customer) {
          limits.add("invalid_response");
          continue;
        }
        const sub = subscriptionId(invoice);
        if (!sub || !scope.subscriptions.has(sub)) continue;
        if (filters.status && invoice.status !== filters.status) continue;
        if (
          invoice.created > upper ||
          (filters.dateFrom && invoice.created * 1000 < filters.dateFrom.getTime()) ||
          (filters.dateTo && invoice.created * 1000 > filters.dateTo.getTime())
        )
          continue;
        if (!collected.has(invoice.id)) collected.set(invoice.id, invoice);
      }
      if (page.has_more) {
        const next = page.data.at(-1)?.id;
        if (!next || scope.cursors.has(next)) {
          limits.add("cursor_stalled");
          continue;
        }
        scope.cursors.add(next);
        scope.cursor = next;
        queue.push(scope);
      }
    } catch {
      limits.add("provider_unavailable");
    }
  }
  if (queue.length)
    limits.add(history.requests >= BILLING_HISTORY_MAX_REQUESTS ? "scan_limit" : "time_limit");
  history.limitations = [...limits];
  history.totalIsExact = !limits.size;
  history.coverage = limits.size ? "partial" : "complete";
  if (!successfulPages) {
    history.source = "database";
    history.totalIsExact = false;
    history.coverage = "partial";
    return { invoices: null, pagination: null, history };
  }
  const sorted = [...collected.values()].sort(
    (a, b) => b.created - a.created || b.id.localeCompare(a.id),
  );
  const pagination = buildPaginationMeta(sorted.length, options.page, options.pageSize);
  const offset = paginationOffset(options.page, options.pageSize);
  return {
    invoices: sorted.slice(offset, offset + options.pageSize).map(item),
    pagination,
    history,
  };
}
