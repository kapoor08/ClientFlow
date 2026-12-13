import { dbForTenant } from "@/server/db/tenant-db";
import { reportDiagnostic } from "@/server/observability/diagnostics";
import { boundedPaginationOptions } from "@/schemas/pagination";
import { DomainError } from "@/server/domain-errors";
import "server-only";

import { and, asc, count, desc, eq, gte, ilike, lte, or, sql } from "drizzle-orm";
import { invoices, clients } from "@/db/schema";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { getInvoiceReadAccess } from "@/server/invoices/read-access";
import type { InvoiceLineItem } from "@/db/schemas/billing";
import { writeAuditLog } from "@/server/security/audit";
import { assertSameTenant } from "@/server/auth/tenant-guard";
import { validateInvoiceClient, invoiceClientJoin } from "@/server/invoices/relationships";
import { InvoiceNotFoundError } from "@/server/invoices/errors";
import { requestedInvoiceNumber, InvoiceNumberError } from "@/server/invoices/numbering";
import {
  createInvoiceSchema,
  updateInvoiceSchema,
  invoiceCurrencySchema,
  calculateInvoiceTotal,
} from "@/schemas/invoices";
import { parseInvoiceInput } from "@/server/invoices/validation";
import { InvoiceInputError } from "@/server/invoices/validation";
import { InvoiceLifecycleError } from "@/server/invoices/lifecycle";
import {
  captureInvoiceTax,
  recalculateInvoiceTax,
  readInvoiceTaxSeller,
} from "@/server/invoices/tax";
import type { InvoiceTaxBreakdown, InvoiceTaxFields } from "@/lib/billing/manual-invoice-tax";
import {
  DEFAULT_PAGE_SIZE,
  buildPaginationMeta,
  paginationOffset,
  type PaginationMeta,
} from "@/utils/pagination";

export type { InvoiceLineItem };

export type InvoiceItem = {
  id: string;
  number: string | null;
  title: string | null;
  status: string;
  isManual: boolean;
  clientId: string | null;
  clientName: string | null;
  lineItems: InvoiceLineItem[] | null;
  notes: string | null;
  amountDueCents: number | null;
  amountPaidCents: number | null;
  currencyCode: string | null;
  invoiceUrl: string | null;
  dueAt: Date | null;
  paidAt: Date | null;
  sentAt: Date | null;
  createdAt: Date;
  subtotalCents?: number | null;
  taxBreakdown?: InvoiceTaxBreakdown | null;
  gstinAtInvoice?: string | null;
  hsnSacCode?: string | null;
};

export type { InvoiceFormValues } from "@/schemas/invoices";
export async function getInvoiceTaxSellerForUser(userId: string) {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx?.canManageSettings) return null;
  return readInvoiceTaxSeller(ctx.organizationId);
}

// ─── List ─────────────────────────────────────────────────────────────────────

const SORTABLE_INVOICE_COLUMNS = {
  number: invoices.number,
  amountDueCents: invoices.amountDueCents,
  createdAt: invoices.createdAt,
  subtotalCents: invoices.subtotalCents,
  taxBreakdown: invoices.taxBreakdown,
  gstinAtInvoice: invoices.gstinAtInvoice,
  hsnSacCode: invoices.hsnSacCode,
  dueAt: invoices.dueAt,
} as const;

type InvoiceSortKey = keyof typeof SORTABLE_INVOICE_COLUMNS;

function resolveInvoiceSort(sort: string | undefined, order: "asc" | "desc") {
  const col =
    SORTABLE_INVOICE_COLUMNS[
      Object.hasOwn(SORTABLE_INVOICE_COLUMNS, sort ?? "") ? (sort as InvoiceSortKey) : "createdAt"
    ];
  return order === "asc" ? asc(col) : desc(col);
}

export type ListInvoicesOptions = {
  page?: number;
  pageSize?: number;
  query?: string;
  status?: string;
  clientId?: string;
  sort?: string;
  order?: "asc" | "desc";
  dateFrom?: Date;
  dateTo?: Date;
};

export async function listInvoicesForUser(
  userId: string,
  options: ListInvoicesOptions = {},
): Promise<{ invoices: InvoiceItem[]; pagination: PaginationMeta } | null> {
  const access = await getInvoiceReadAccess(userId);
  if (!access) return null;

  options = boundedPaginationOptions(options, DEFAULT_PAGE_SIZE);
  const {
    page = 1,
    pageSize = DEFAULT_PAGE_SIZE,
    query = "",
    status,
    clientId,
    sort,
    order = "desc",
    dateFrom,
    dateTo,
  } = options;

  const trimmedQuery = query.trim();

  const whereClause = and(
    access.predicate,
    trimmedQuery
      ? or(
          ilike(invoices.number, `%${trimmedQuery}%`),
          ilike(invoices.title, `%${trimmedQuery}%`),
          ilike(clients.name, `%${trimmedQuery}%`),
        )
      : undefined,
    status ? eq(invoices.status, status) : undefined,
    clientId ? eq(clients.id, clientId) : undefined,
    dateFrom ? gte(invoices.createdAt, dateFrom) : undefined,
    dateTo ? lte(invoices.createdAt, dateTo) : undefined,
  );

  const tenantDb = dbForTenant(access.context.organizationId);
  const [{ total }] = await tenantDb
    .select({ total: count() })
    .from(invoices)
    .leftJoin(clients, invoiceClientJoin())
    .where(whereClause);

  const rows = await tenantDb
    .select({
      id: invoices.id,
      number: invoices.number,
      title: invoices.title,
      status: invoices.status,
      isManual: invoices.isManual,
      clientId: clients.id,
      clientName: clients.name,
      lineItems: invoices.lineItems,
      notes: invoices.notes,
      amountDueCents: invoices.amountDueCents,
      amountPaidCents: invoices.amountPaidCents,
      currencyCode: invoices.currencyCode,
      invoiceUrl: invoices.invoiceUrl,
      dueAt: invoices.dueAt,
      paidAt: invoices.paidAt,
      sentAt: invoices.sentAt,
      createdAt: invoices.createdAt,
      subtotalCents: invoices.subtotalCents,
      taxBreakdown: invoices.taxBreakdown,
      gstinAtInvoice: invoices.gstinAtInvoice,
      hsnSacCode: invoices.hsnSacCode,
    })
    .from(invoices)
    .leftJoin(clients, invoiceClientJoin())
    .where(whereClause)
    .orderBy(resolveInvoiceSort(sort, order), asc(invoices.id))
    .limit(pageSize)
    .offset(paginationOffset(page, pageSize));

  return {
    invoices: rows.map((r) => ({
      ...r,
      lineItems: (r.lineItems as InvoiceLineItem[] | null) ?? null,
    })),
    pagination: buildPaginationMeta(total, page, pageSize),
  };
}

export async function getInvoiceForUser(
  userId: string,
  invoiceId: string,
): Promise<InvoiceItem | null> {
  const access = await getInvoiceReadAccess(userId);
  if (!access) return null;
  const ctx = access.context;

  const tenantDb = dbForTenant(access.context.organizationId);
  const [row] = await tenantDb
    .select({
      id: invoices.id,
      organizationId: invoices.organizationId,
      number: invoices.number,
      title: invoices.title,
      status: invoices.status,
      isManual: invoices.isManual,
      clientId: clients.id,
      clientName: clients.name,
      lineItems: invoices.lineItems,
      notes: invoices.notes,
      amountDueCents: invoices.amountDueCents,
      amountPaidCents: invoices.amountPaidCents,
      currencyCode: invoices.currencyCode,
      invoiceUrl: invoices.invoiceUrl,
      dueAt: invoices.dueAt,
      paidAt: invoices.paidAt,
      sentAt: invoices.sentAt,
      createdAt: invoices.createdAt,
      subtotalCents: invoices.subtotalCents,
      taxBreakdown: invoices.taxBreakdown,
      gstinAtInvoice: invoices.gstinAtInvoice,
      hsnSacCode: invoices.hsnSacCode,
    })
    .from(invoices)
    .leftJoin(clients, invoiceClientJoin())
    .where(and(eq(invoices.id, invoiceId), access.predicate))
    .limit(1);

  if (!row) return null;
  assertSameTenant(row.organizationId, ctx.organizationId, {
    entity: "invoice",
    entityId: row.id,
  });

  return {
    ...row,
    lineItems: (row.lineItems as InvoiceLineItem[] | null) ?? null,
  };
}

export async function createInvoiceForUser(
  userId: string,
  value: unknown,
): Promise<{ invoiceId: string }> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) throw DomainError.forbidden("No active organization found.");
  if (!ctx.canManageSettings) throw DomainError.forbidden("Only admins can create invoices.");

  const input = parseInvoiceInput(createInvoiceSchema, value);
  const currencyCode = parseInvoiceInput(
    invoiceCurrencySchema,
    input.currencyCode ?? ctx.currencyCode ?? "USD",
    "currencyCode",
  );
  await validateInvoiceClient(ctx.organizationId, input.clientId);

  const id = crypto.randomUUID();
  const number = requestedInvoiceNumber(input.number);
  const taxFields = await captureInvoiceTax(
    ctx.organizationId,
    currencyCode,
    calculateInvoiceTotal(input.lineItems),
    input.tax ?? { mode: "none" },
  );

  const tenantDb = dbForTenant(ctx.organizationId);
  const [created] = await tenantDb
    .insert(invoices)
    .values({
      id,
      organizationId: ctx.organizationId,
      clientId: input.clientId,
      number,
      title: input.title.trim(),
      isManual: true,
      lineItems: input.lineItems,
      notes: input.notes?.trim() || null,
      status: "draft",
      ...taxFields,
      amountPaidCents: 0,
      currencyCode,
      dueAt: input.dueAt ? new Date(input.dueAt) : null,
    })
    .returning({ number: invoices.number });
  if (!created?.number) throw new Error("Invoice creation is unavailable.");

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "invoice.created",
    entityType: "invoice",
    entityId: id,
    metadata: { number: created.number, title: input.title.trim() },
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.invoices", error));

  return { invoiceId: id };
}

export async function updateInvoiceForUser(
  userId: string,
  invoiceId: string,
  value: unknown,
): Promise<void> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) throw DomainError.forbidden("No active organization found.");
  if (!ctx.canManageSettings) throw DomainError.forbidden("Only admins can update invoices.");

  const tenantDb = dbForTenant(ctx.organizationId);
  const [existing] = await tenantDb
    .select({
      id: invoices.id,
      isManual: invoices.isManual,
      currencyCode: invoices.currencyCode,
      clientId: invoices.clientId,
      lineItems: invoices.lineItems,
      amountDueCents: invoices.amountDueCents,
      subtotalCents: invoices.subtotalCents,
      taxBreakdown: invoices.taxBreakdown,
      gstinAtInvoice: invoices.gstinAtInvoice,
      hsnSacCode: invoices.hsnSacCode,
    })
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, ctx.organizationId)))
    .limit(1);

  if (!existing) throw new InvoiceNotFoundError();
  if (!existing.isManual) throw DomainError.conflict("Stripe invoices cannot be edited here.");
  if (value && typeof value === "object" && Object.hasOwn(value, "number"))
    throw new InvoiceNumberError(
      "Invoice numbers cannot be changed.",
      409,
      "INVOICE_NUMBER_IMMUTABLE",
    );

  const input = parseInvoiceInput(updateInvoiceSchema, value);
  if (input.lineItems)
    parseInvoiceInput(invoiceCurrencySchema, existing.currencyCode, "currencyCode");
  if (input.clientId !== undefined) await validateInvoiceClient(ctx.organizationId, input.clientId);

  let taxFields: InvoiceTaxFields | undefined;
  const savedContext = existing.taxBreakdown?.manual;
  if (
    input.clientId !== undefined &&
    input.clientId !== existing.clientId &&
    savedContext &&
    savedContext.mode !== "none" &&
    !input.tax
  )
    throw new InvoiceInputError(
      "tax",
      "Provide the new client's tax treatment when changing a taxed invoice's client.",
    );
  if (input.lineItems || input.tax) {
    const currency = parseInvoiceInput(
      invoiceCurrencySchema,
      existing.currencyCode,
      "currencyCode",
    );
    let subtotal: number;
    try {
      subtotal = calculateInvoiceTotal(input.lineItems ?? existing.lineItems);
    } catch {
      throw new InvoiceInputError(
        "lineItems",
        "Review the draft's line items before changing its tax treatment.",
      );
    }
    if (input.tax)
      taxFields = await captureInvoiceTax(ctx.organizationId, currency, subtotal, input.tax);
    else if (savedContext) taxFields = recalculateInvoiceTax(subtotal, currency, savedContext);
    else {
      if (existing.taxBreakdown || existing.gstinAtInvoice || existing.hsnSacCode)
        throw new InvoiceInputError(
          "tax",
          "Choose an explicit tax treatment to reconcile this legacy draft.",
        );
      taxFields = await captureInvoiceTax(ctx.organizationId, currency, subtotal, { mode: "none" });
    }
  }
  // Compare the full financial input tuple, avoiding timestamp precision/clock assumptions.
  const needsFinancialComparison = Boolean(taxFields || input.clientId !== undefined);
  const financialUnchanged = needsFinancialComparison
    ? and(
        sql`${invoices.lineItems} IS NOT DISTINCT FROM ${existing.lineItems === null ? null : JSON.stringify(existing.lineItems)}::jsonb`,
        sql`${invoices.taxBreakdown} IS NOT DISTINCT FROM ${existing.taxBreakdown === null ? null : JSON.stringify(existing.taxBreakdown)}::jsonb`,
        sql`${invoices.subtotalCents} IS NOT DISTINCT FROM ${existing.subtotalCents}`,
        sql`${invoices.amountDueCents} IS NOT DISTINCT FROM ${existing.amountDueCents}`,
        sql`${invoices.clientId} IS NOT DISTINCT FROM ${existing.clientId}`,
        sql`${invoices.currencyCode} IS NOT DISTINCT FROM ${existing.currencyCode}`,
        sql`${invoices.gstinAtInvoice} IS NOT DISTINCT FROM ${existing.gstinAtInvoice}`,
        sql`${invoices.hsnSacCode} IS NOT DISTINCT FROM ${existing.hsnSacCode}`,
      )
    : undefined;

  const [updated] = await tenantDb
    .update(invoices)
    .set({
      ...(input.title !== undefined && { title: input.title.trim() }),
      ...(input.clientId !== undefined && { clientId: input.clientId }),
      ...(input.lineItems !== undefined && { lineItems: input.lineItems }),
      ...taxFields,
      ...(input.notes !== undefined && { notes: input.notes?.trim() || null }),
      ...(input.dueAt !== undefined && { dueAt: input.dueAt ? new Date(input.dueAt) : null }),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(invoices.id, invoiceId),
        eq(invoices.organizationId, ctx.organizationId),
        eq(invoices.isManual, true),
        financialUnchanged,
      ),
    )
    .returning({
      number: invoices.number,
      title: invoices.title,
      amountDueCents: invoices.amountDueCents,
    });
  if (!updated) {
    if (needsFinancialComparison)
      throw new InvoiceLifecycleError(
        "Invoice financial details changed. Refresh before retrying.",
        "INVOICE_EDIT_CONFLICT",
      );
    throw new InvoiceNotFoundError();
  }

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "invoice.updated",
    entityType: "invoice",
    entityId: invoiceId,
    metadata: {
      number: updated?.number ?? undefined,
      title: updated?.title ?? undefined,
      amountCents: updated?.amountDueCents ?? undefined,
    },
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.invoices", error));
}

async function transitionManualInvoiceForUser(
  userId: string,
  invoiceId: string,
  status: "sent" | "paid" | "void",
): Promise<void> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) throw DomainError.forbidden("No active organization found.");
  if (!ctx.canManageSettings) throw DomainError.forbidden("Only admins can change invoice state.");
  // One row-locked UPDATE: the database derives metadata from the current row,
  // freezes issued content and makes repeat actions preserve original timestamps.
  const tenantDb = dbForTenant(ctx.organizationId);
  const [invoice] = await tenantDb
    .update(invoices)
    .set({ status })
    .where(
      and(
        eq(invoices.id, invoiceId),
        eq(invoices.organizationId, ctx.organizationId),
        eq(invoices.isManual, true),
      ),
    )
    .returning({
      number: invoices.number,
      title: invoices.title,
      amountDueCents: invoices.amountDueCents,
    });
  if (!invoice) throw new InvoiceNotFoundError();
  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action:
      status === "void" ? "invoice.voided" : status === "paid" ? "invoice.paid" : "invoice.sent",
    entityType: "invoice",
    entityId: invoiceId,
    metadata: {
      number: invoice.number ?? undefined,
      title: invoice.title ?? undefined,
      amountCents: invoice.amountDueCents ?? undefined,
    },
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.invoices", error));
}
export async function markInvoicePaidForUser(userId: string, invoiceId: string): Promise<void> {
  await transitionManualInvoiceForUser(userId, invoiceId, "paid");
}
export async function markInvoiceSentForUser(userId: string, invoiceId: string): Promise<void> {
  await transitionManualInvoiceForUser(userId, invoiceId, "sent");
}
export async function voidInvoiceForUser(userId: string, invoiceId: string): Promise<void> {
  await transitionManualInvoiceForUser(userId, invoiceId, "void");
}
export type InvoicePDFData = {
  invoice: InvoiceItem & { clientContactEmail: string | null; clientContactPhone: string | null };
  orgName: string;
  logoUrl: string | null;
  currencyCode: string;
};

export async function getInvoicePDFDataForUser(
  userId: string,
  invoiceId: string,
): Promise<InvoicePDFData | null> {
  const access = await getInvoiceReadAccess(userId);
  if (!access) return null;
  const ctx = access.context;

  const tenantDb = dbForTenant(access.context.organizationId);
  const [row] = await tenantDb
    .select({
      id: invoices.id,
      number: invoices.number,
      title: invoices.title,
      status: invoices.status,
      isManual: invoices.isManual,
      clientId: clients.id,
      clientName: clients.name,
      clientContactEmail: clients.contactEmail,
      clientContactPhone: clients.contactPhone,
      lineItems: invoices.lineItems,
      notes: invoices.notes,
      amountDueCents: invoices.amountDueCents,
      amountPaidCents: invoices.amountPaidCents,
      currencyCode: invoices.currencyCode,
      invoiceUrl: invoices.invoiceUrl,
      dueAt: invoices.dueAt,
      paidAt: invoices.paidAt,
      sentAt: invoices.sentAt,
      createdAt: invoices.createdAt,
      subtotalCents: invoices.subtotalCents,
      taxBreakdown: invoices.taxBreakdown,
      gstinAtInvoice: invoices.gstinAtInvoice,
      hsnSacCode: invoices.hsnSacCode,
    })
    .from(invoices)
    .leftJoin(clients, invoiceClientJoin())
    .where(and(eq(invoices.id, invoiceId), access.predicate))
    .limit(1);

  if (!row) return null;

  return {
    invoice: {
      ...row,
      lineItems: (row.lineItems as InvoiceLineItem[] | null) ?? null,
      clientContactEmail: row.clientContactEmail ?? null,
      clientContactPhone: row.clientContactPhone ?? null,
    },
    orgName: ctx.organizationName,
    logoUrl: ctx.logoUrl ?? null,
    currencyCode: (row.currencyCode ?? ctx.currencyCode ?? "USD").toUpperCase(),
  };
}

export async function deleteInvoiceForUser(userId: string, invoiceId: string): Promise<void> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) throw DomainError.forbidden("No active organization found.");
  if (!ctx.canManageSettings) throw DomainError.forbidden("Only admins can delete invoices.");

  const tenantDb = dbForTenant(ctx.organizationId);
  const [existing] = await tenantDb
    .select({
      id: invoices.id,
      number: invoices.number,
      title: invoices.title,
      amountDueCents: invoices.amountDueCents,
      isManual: invoices.isManual,
      status: invoices.status,
    })
    .from(invoices)
    .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, ctx.organizationId)))
    .limit(1);

  if (!existing) throw DomainError.notFound("Invoice not found.");
  if (!existing.isManual) throw DomainError.conflict("Stripe invoices cannot be deleted.");
  if (existing.status !== "draft")
    throw new InvoiceNumberError(
      "Issued invoices must be voided instead of deleted.",
      409,
      "INVOICE_REQUIRES_VOID",
    );

  const [deleted] = await tenantDb
    .delete(invoices)
    .where(
      and(
        eq(invoices.id, invoiceId),
        eq(invoices.organizationId, ctx.organizationId),
        eq(invoices.isManual, true),
        eq(invoices.status, "draft"),
      ),
    )
    .returning({ id: invoices.id });
  if (!deleted) throw new InvoiceNumberError("Invoice state changed. Refresh before retrying.");

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "invoice.deleted",
    entityType: "invoice",
    entityId: invoiceId,
    metadata: {
      number: existing.number ?? undefined,
      title: existing.title ?? undefined,
      amountCents: existing.amountDueCents ?? undefined,
    },
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.invoices", error));
}
