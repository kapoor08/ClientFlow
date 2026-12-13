import "server-only";
import type { InvoiceItem } from "@/server/invoices";
import type { InvoiceListItem, InvoiceListResponse } from "@/shared/contracts/invoices";
import type { PaginationMeta } from "@/shared/contracts/pagination";
import { buildPaginationMeta } from "@/utils/pagination";

export function toInvoiceListItem(record: InvoiceItem): InvoiceListItem {
  return {
    id: record.id,
    number: record.number,
    title: record.title,
    status: record.status,
    isManual: record.isManual,
    clientId: record.clientId,
    clientName: record.clientName,
    amountDueCents: record.amountDueCents,
    amountPaidCents: record.amountPaidCents,
    currencyCode: record.currencyCode,
    invoiceUrl: record.invoiceUrl,
    dueAt: record.dueAt?.toISOString() ?? null,
    paidAt: record.paidAt?.toISOString() ?? null,
    sentAt: record.sentAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    subtotalCents: record.subtotalCents ?? null,
    taxBreakdown: record.taxBreakdown ?? null,
    gstinAtInvoice: record.gstinAtInvoice ?? null,
    hsnSacCode: record.hsnSacCode ?? null,
  };
}

export function toInvoiceListResponse(
  result: { invoices: InvoiceItem[]; pagination: PaginationMeta } | null,
  requested: { page: number; pageSize: number },
): InvoiceListResponse {
  return {
    invoices: result?.invoices.map(toInvoiceListItem) ?? [],
    pagination: result?.pagination ?? buildPaginationMeta(0, requested.page, requested.pageSize),
  };
}
