import { BILLING_INVOICE_STATUS_OPTIONS } from "@/constants/billing";
import type { InvoiceListItem } from "@/shared/contracts/invoices";
export type {
  InvoiceListItem,
  InvoiceListResponse,
  ListInvoicesParams,
} from "@/shared/contracts/invoices";

// ─── Manual invoice display constants ─────────────────────────────────────────
// Stripe-flavored status maps live in the client-portal/invoices page since
// they use a different vocabulary (open/uncollectible/void).

export const INVOICE_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  sent: "Sent",
  paid: "Paid",
  payment_failed: "Payment Failed",
  void: "Voided",
};

export const INVOICE_STATUS_STYLES: Record<string, string> = {
  draft: "bg-secondary text-muted-foreground",
  sent: "bg-info/10 text-info",
  paid: "bg-success/10 text-success",
  payment_failed: "bg-destructive/10 text-destructive",
  void: "bg-secondary text-muted-foreground",
};

export const INVOICE_STATUS_OPTIONS = Object.entries(INVOICE_STATUS_LABELS).map(
  ([value, label]) => ({ value, label }),
);

export { BILLING_INVOICE_STATUS_OPTIONS };

export const INVOICE_PAYMENT_CONFIRMATION =
  "Confirm that full payment has been received. This records full settlement and locks the invoice against edits or reopening.";
export function manualInvoiceActions(invoice: Pick<InvoiceListItem, "isManual" | "status">) {
  const unpaid = invoice.isManual && ["draft", "sent", "payment_failed"].includes(invoice.status);
  return {
    canMarkSent: invoice.isManual && ["draft", "payment_failed"].includes(invoice.status),
    canMarkPaid: unpaid,
    canVoid: unpaid,
    canDelete: invoice.isManual && invoice.status === "draft",
  };
}
