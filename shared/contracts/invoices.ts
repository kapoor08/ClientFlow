import type { InvoiceTaxBreakdown } from "./invoice-tax";
import type { PaginationMeta } from "./pagination";

/** List wire/RSC projection. Detail-only notes and line items are excluded. */
export type InvoiceListItem = {
  id: string;
  number: string | null;
  title: string | null;
  status: string;
  isManual: boolean;
  clientId: string | null;
  clientName: string | null;
  amountDueCents: number | null;
  amountPaidCents: number | null;
  currencyCode: string | null;
  invoiceUrl: string | null;
  dueAt: string | null;
  paidAt: string | null;
  sentAt: string | null;
  createdAt: string;
  subtotalCents?: number | null;
  taxBreakdown?: InvoiceTaxBreakdown | null;
  gstinAtInvoice?: string | null;
  hsnSacCode?: string | null;
};

export type InvoiceListResponse = {
  invoices: InvoiceListItem[];
  pagination: PaginationMeta;
};

export const INVOICE_SORT_KEYS = [
  "number",
  "amountDueCents",
  "createdAt",
  "subtotalCents",
  "taxBreakdown",
  "gstinAtInvoice",
  "hsnSacCode",
  "dueAt",
] as const;

export type ListInvoicesParams = {
  page?: number;
  pageSize?: number;
  q?: string;
  status?: string;
  clientId?: string;
  sort?: (typeof INVOICE_SORT_KEYS)[number];
  order?: "asc" | "desc";
  dateFrom?: string;
  dateTo?: string;
};
