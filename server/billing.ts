import { dbForTenant } from "@/server/db/tenant-db";
import { reportDiagnostic } from "@/server/observability/diagnostics";
import { boundedPaginationOptions } from "@/schemas/pagination";
import "server-only";

import { and, count, desc, eq, gte, isNotNull, isNull, lte } from "drizzle-orm";
import {
  plans,
  planFeatureLimits,
  subscriptions,
  organizationCurrentSubscriptions,
  invoices,
  clients,
  projects,
  organizationMemberships,
  usageCounters,
} from "@/db/schema";
import { utcUsageMonth } from "@/server/subscription/usage-period";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { getPlanLimits } from "@/config/plan-limits";
import { loadStripeInvoiceWindow } from "@/server/billing/invoice-history";
import { BILLING_HISTORY_MAX_BINDINGS } from "@/config/billing-history";
import { billingHistoryFiltersSchema } from "@/schemas/billing-history";
import type { BillingInvoiceHistory } from "@/shared/contracts/billing-history";
import { buildPaginationMeta, paginationOffset, type PaginationMeta } from "@/utils/pagination";

export type BillingInvoiceItem = {
  id: string;
  number: string | null;
  externalInvoiceId: string | null;
  status: string;
  amountDueCents: number | null;
  amountPaidCents: number | null;
  currencyCode: string | null;
  invoiceUrl: string | null;
  invoicePdfUrl: string | null;
  dueAt: Date | null;
  paidAt: Date | null;
  createdAt: Date;
};

export type BillingUsageStat = {
  used: number;
  limit: number | null;
};

export type BillingSubscriptionInfo = {
  planName: string;
  planCode: string;
  status: string;
  billingCycle: string | null;
  currentPeriodEnd: Date | null;
  monthlyPriceCents: number | null;
  yearlyPriceCents: number | null;
  cancelAtPeriodEnd: boolean;
};

export type BillingContext = {
  subscription: BillingSubscriptionInfo | null;
  usage: {
    members: BillingUsageStat;
    projects: BillingUsageStat;
    clients: BillingUsageStat;
    tasksThisMonth: BillingUsageStat;
    commentsThisMonth: BillingUsageStat;
    fileUploadsThisMonth: BillingUsageStat;
  };
  invoices: BillingInvoiceItem[];
  invoicePagination: PaginationMeta;
  invoiceHistory: BillingInvoiceHistory;
};

function maskId(value: string | null | undefined) {
  if (!value) return null;
  return value.length <= 10 ? value : `${value.slice(0, 6)}...${value.slice(-4)}`;
}

function summarizeInvoices(invoices: BillingInvoiceItem[]) {
  return invoices.slice(0, 5).map((invoice) => ({
    id: invoice.id,
    number: invoice.number,
    externalInvoiceId: invoice.externalInvoiceId,
    status: invoice.status,
    amountDueCents: invoice.amountDueCents,
    amountPaidCents: invoice.amountPaidCents,
    hasInvoiceUrl: !!invoice.invoiceUrl,
    hasInvoicePdfUrl: !!invoice.invoicePdfUrl,
  }));
}

export type GetBillingContextOptions = {
  dateFrom?: Date;
  dateTo?: Date;
  status?: string;
  page?: number;
  pageSize?: number;
};

export async function getBillingContextForUser(
  userId: string,
  options: GetBillingContextOptions = {},
): Promise<BillingContext | null> {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) return null;

  const orgId = context.organizationId;
  options = boundedPaginationOptions(options, 10);
  billingHistoryFiltersSchema.parse(options);
  const { dateFrom, dateTo, status, page = 1, pageSize = 10 } = options;

  reportDiagnostic(
    "info",
    "application.server.billing",
    "[Billing][Invoices] Loading billing context",
    {
      userId: maskId(userId),
      organizationId: maskId(orgId),
      dateFrom: dateFrom?.toISOString() ?? null,
      dateTo: dateTo?.toISOString() ?? null,
      page,
      pageSize,
    },
  );

  const subscriptionRows = await dbForTenant(context.organizationId)
    .select({
      stripeSubscriptionId: subscriptions.stripeSubscriptionId,
      stripeCustomerId: subscriptions.stripeCustomerId,
    })
    .from(subscriptions)
    .where(eq(subscriptions.organizationId, orgId))
    .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
    .limit(BILLING_HISTORY_MAX_BINDINGS + 1);

  reportDiagnostic(
    "info",
    "application.server.billing",
    "[Billing][Invoices] Subscription rows loaded",
    {
      count: subscriptionRows.length,
      rows: subscriptionRows.map((row) => ({
        stripeSubscriptionId: maskId(row.stripeSubscriptionId),
        stripeCustomerId: maskId(row.stripeCustomerId),
      })),
    },
  );

  // Fetch subscription + plan via the pointer table
  const [subRow] = await dbForTenant(context.organizationId)
    .select({
      status: subscriptions.status,
      billingCycle: subscriptions.billingCycle,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      cancelAtPeriodEnd: subscriptions.cancelAtPeriodEnd,
      planId: plans.id,
      planName: plans.name,
      planCode: plans.code,
      monthlyPriceCents: plans.monthlyPriceCents,
      yearlyPriceCents: plans.yearlyPriceCents,
    })
    .from(organizationCurrentSubscriptions)
    .innerJoin(subscriptions, eq(organizationCurrentSubscriptions.subscriptionId, subscriptions.id))
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(eq(organizationCurrentSubscriptions.organizationId, orgId))
    .limit(1);

  reportDiagnostic(
    "info",
    "application.server.billing",
    "[Billing][Invoices] Current subscription loaded",
    {
      hasSubscription: !!subRow,
      planCode: subRow?.planCode ?? null,
      status: subRow?.status ?? null,
      billingCycle: subRow?.billingCycle ?? null,
    },
  );

  // Fetch plan feature limits if a subscription exists
  let memberLimit: number | null = null;
  let projectLimit: number | null = null;
  let clientLimit: number | null = null;

  if (subRow?.planId) {
    const limits = await dbForTenant(context.organizationId)
      .select({
        featureKey: planFeatureLimits.featureKey,
        limitValue: planFeatureLimits.limitValue,
      })
      .from(planFeatureLimits)
      .where(eq(planFeatureLimits.planId, subRow.planId));

    for (const lim of limits) {
      if (lim.featureKey === "team_members") memberLimit = lim.limitValue;
      if (lim.featureKey === "projects") projectLimit = lim.limitValue;
      if (lim.featureKey === "clients") clientLimit = lim.limitValue;
    }
  }

  // Monthly quota limits from plan config
  const planCode = subRow?.planCode ?? "free";
  const planLimits = getPlanLimits(planCode);

  // Fall back to plan config limits when the DB planFeatureLimits table has no rows
  if (memberLimit === null) memberLimit = planLimits.teamMembers;
  if (projectLimit === null) projectLimit = planLimits.projects;
  if (clientLimit === null) clientLimit = planLimits.clients;

  // Real usage counts + monthly quotas + invoices - run in parallel
  const [
    memberCountRows,
    projectCountRows,
    clientCountRows,
    fallbackInvoiceCountRows,
    fallbackInvoiceRows,
    monthlyUsageRows,
  ] = await Promise.all([
    dbForTenant(context.organizationId)
      .select({ value: count(organizationMemberships.id) })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.status, "active"),
        ),
      ),

    dbForTenant(context.organizationId)
      .select({ value: count(projects.id) })
      .from(projects)
      .where(and(eq(projects.organizationId, orgId), isNull(projects.deletedAt))),

    dbForTenant(context.organizationId)
      .select({ value: count(clients.id) })
      .from(clients)
      .where(and(eq(clients.organizationId, orgId), isNull(clients.deletedAt))),

    dbForTenant(context.organizationId)
      .select({ value: count(invoices.id) })
      .from(invoices)
      .where(
        and(
          eq(invoices.organizationId, orgId),
          isNotNull(invoices.subscriptionId),
          status ? eq(invoices.status, status) : undefined,
          dateFrom ? gte(invoices.createdAt, dateFrom) : undefined,
          dateTo ? lte(invoices.createdAt, dateTo) : undefined,
        ),
      ),

    dbForTenant(context.organizationId)
      .select({
        id: invoices.id,
        number: invoices.number,
        externalInvoiceId: invoices.externalInvoiceId,
        status: invoices.status,
        amountDueCents: invoices.amountDueCents,
        amountPaidCents: invoices.amountPaidCents,
        currencyCode: invoices.currencyCode,
        invoiceUrl: invoices.invoiceUrl,
        dueAt: invoices.dueAt,
        paidAt: invoices.paidAt,
        createdAt: invoices.createdAt,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.organizationId, orgId),
          isNotNull(invoices.subscriptionId),
          status ? eq(invoices.status, status) : undefined,
          dateFrom ? gte(invoices.createdAt, dateFrom) : undefined,
          dateTo ? lte(invoices.createdAt, dateTo) : undefined,
        ),
      )
      .orderBy(desc(invoices.createdAt), desc(invoices.id))
      .limit(pageSize)
      .offset(paginationOffset(page, pageSize)),

    dbForTenant(context.organizationId)
      .select({ featureKey: usageCounters.featureKey, usedValue: usageCounters.usedValue })
      .from(usageCounters)
      .where(
        and(
          eq(usageCounters.organizationId, orgId),
          eq(usageCounters.periodStart, utcUsageMonth()),
        ),
      ),
  ]);

  const fallbackInvoices: BillingInvoiceItem[] = fallbackInvoiceRows.map((invoice) => ({
    ...invoice,
    invoicePdfUrl: null,
  }));
  const fallbackPagination = buildPaginationMeta(
    fallbackInvoiceCountRows[0]?.value ?? 0,
    page,
    pageSize,
  );

  reportDiagnostic(
    "info",
    "application.server.billing",
    "[Billing][Invoices] Fallback DB invoices loaded",
    {
      count: fallbackInvoices.length,
      total: fallbackPagination.total,
      preview: summarizeInvoices(fallbackInvoices),
    },
  );

  const stripeInvoiceResult = await loadStripeInvoiceWindow(subscriptionRows, {
    dateFrom,
    dateTo,
    status,
    page,
    pageSize,
  });
  const orgInvoices = stripeInvoiceResult.invoices ?? fallbackInvoices;
  const invoicePagination = stripeInvoiceResult.pagination ?? fallbackPagination;

  reportDiagnostic(
    "info",
    "application.server.billing",
    "[Billing][Invoices] Final invoice source selected",
    {
      source: stripeInvoiceResult.history.source,
      count: orgInvoices.length,
      total: invoicePagination.total,
      page: invoicePagination.page,
      pageSize: invoicePagination.pageSize,
      preview: summarizeInvoices(orgInvoices),
    },
  );

  return {
    subscription: subRow
      ? {
          planName: subRow.planName,
          planCode: subRow.planCode,
          status: subRow.status,
          billingCycle: subRow.billingCycle,
          currentPeriodEnd: subRow.currentPeriodEnd,
          monthlyPriceCents: subRow.monthlyPriceCents,
          yearlyPriceCents: subRow.yearlyPriceCents,
          cancelAtPeriodEnd: subRow.cancelAtPeriodEnd,
        }
      : null,
    usage: {
      members: { used: memberCountRows[0]?.value ?? 0, limit: memberLimit },
      projects: { used: projectCountRows[0]?.value ?? 0, limit: projectLimit },
      clients: { used: clientCountRows[0]?.value ?? 0, limit: clientLimit },
      tasksThisMonth: {
        used: monthlyUsageRows.find((r) => r.featureKey === "tasks_created")?.usedValue ?? 0,
        limit: planLimits.tasksPerMonth,
      },
      commentsThisMonth: {
        used: monthlyUsageRows.find((r) => r.featureKey === "comments_created")?.usedValue ?? 0,
        limit: planLimits.commentsPerMonth,
      },
      fileUploadsThisMonth: {
        used: monthlyUsageRows.find((r) => r.featureKey === "files_uploaded")?.usedValue ?? 0,
        limit: planLimits.fileUploadsPerMonth,
      },
    },
    invoices: orgInvoices,
    invoicePagination,
    invoiceHistory: stripeInvoiceResult.history,
  };
}
