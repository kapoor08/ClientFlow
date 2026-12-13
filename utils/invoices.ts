import { calculateInvoiceLineCents, type ManualInvoiceLineItem } from "@/schemas/invoices";
import type { InvoiceTaxBreakdown } from "@/lib/billing/manual-invoice-tax";

export function invoiceTaxPresentation(invoice: {
  subtotalCents?: number | null;
  amountDueCents?: number | null;
  taxBreakdown?: InvoiceTaxBreakdown | null;
  gstinAtInvoice?: string | null;
  hsnSacCode?: string | null;
}) {
  const tax = invoice.taxBreakdown;
  const context = tax?.manual;
  const rows: { label: string; amount: number }[] = [];
  let note: string | null = null;
  if (
    tax &&
    ["intra_state", "inter_state", "exempt"].includes(tax.regime) &&
    [tax.cgstCents, tax.sgstCents, tax.igstCents, tax.totalTaxCents].every(
      (value) => Number.isInteger(value) && value >= 0,
    ) &&
    tax.cgstCents + tax.sgstCents + tax.igstCents === tax.totalTaxCents
  ) {
    if (context?.mode === "none")
      rows.push({ label: "GST not applied", amount: tax.totalTaxCents });
    else if (tax.regime === "exempt") {
      rows.push({
        label: context?.mode === "exempt" ? "GST exemption (declared)" : "Tax (exempt)",
        amount: tax.totalTaxCents,
      });
      note = context?.exemptionReason ?? null;
    } else if (tax.regime === "intra_state")
      rows.push(
        { label: context ? "CGST (9%)" : "CGST", amount: tax.cgstCents },
        { label: context ? "SGST (9%)" : "SGST", amount: tax.sgstCents },
      );
    else if (tax.regime === "inter_state")
      rows.push({ label: context ? "IGST (18%)" : "IGST", amount: tax.igstCents });
  } else note = "Tax snapshot unavailable for this invoice.";
  if (
    tax &&
    invoice.subtotalCents != null &&
    invoice.amountDueCents != null &&
    rows.length &&
    invoice.subtotalCents + tax.totalTaxCents !== invoice.amountDueCents
  )
    note = "The recorded tax breakdown differs from the invoice total and requires review.";
  return {
    rows,
    note,
    sellerName: context?.sellerName ?? null,
    sellerGstin: context?.sellerGstin ?? null,
    buyerGstin: context?.buyerGstin ?? null,
    sellerStateCode: context?.sellerStateCode ?? null,
    buyerStateCode: context?.buyerStateCode ?? null,
    hsnSacCode: invoice.hsnSacCode ?? null,
    recordedGstin: context ? null : (invoice.gstinAtInvoice ?? null),
  };
}

/** Retained historical data is not silently migrated to a new precision contract. */
export function invoiceDisplayLineCents(item: ManualInvoiceLineItem): number {
  try {
    return calculateInvoiceLineCents(item);
  } catch {
    return item.quantity * item.unitPriceCents;
  }
}

/** Due dates use the UTC calendar day on every display surface. */
export function formatInvoiceDueDate(
  value: Date | string | null | undefined,
  long = false,
): string {
  if (!value) return "-";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "-";
  return new Intl.DateTimeFormat("en-US", {
    month: long ? "long" : "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}
