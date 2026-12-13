"use client";

import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";

import { useState } from "react";
import { MoreHorizontal, ExternalLink, CheckCircle2, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import type { InvoiceListItem as InvoiceItem } from "@/core/invoices/entity";
import { INVOICE_STATUS_STYLES as STATUS_STYLES } from "@/core/invoices/entity";
import { manualInvoiceActions, INVOICE_PAYMENT_CONFIRMATION } from "@/core/invoices/entity";
import { formatDate } from "@/utils/date";
import { formatInvoiceDueDate } from "@/utils/invoices";
import { formatCurrency } from "@/utils/currency";

type Props = {
  invoice: InvoiceItem;
  onUpdated: () => void;
};

export function InvoiceRow({ invoice, onUpdated }: Props) {
  const [busy, setBusy] = useState(false);
  const actions = manualInvoiceActions(invoice);

  async function patchAction(action: "mark_paid" | "mark_sent" | "void") {
    if (action === "mark_paid" && !confirm(INVOICE_PAYMENT_CONFIRMATION)) return;
    if (
      action === "void" &&
      !confirm(
        "Void this invoice? Its record and number will be retained and it cannot be reopened.",
      )
    )
      return;
    setBusy(true);
    try {
      const res = await workspaceFetch(`/api/invoices/${invoice.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.error ?? "Action failed.");
      }
      toast.success(
        action === "void"
          ? "Invoice voided."
          : action === "mark_paid"
            ? "Marked as paid."
            : "Marked as sent.",
      );
      onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (
      !confirm(`Delete invoice ${invoice.number ?? invoice.id.slice(0, 8)}? This cannot be undone.`)
    )
      return;
    setBusy(true);
    try {
      const res = await workspaceFetch(`/api/invoices/${invoice.id}`, { method: "DELETE" });
      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.error ?? "Delete failed.");
      }
      toast.success("Invoice deleted.");
      onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setBusy(false);
    }
  }

  const statusLabel = invoice.status === "void" ? "Voided" : invoice.status.replace("_", " ");
  const statusStyle = STATUS_STYLES[invoice.status] ?? "bg-secondary text-muted-foreground";
  const amount = formatCurrency(
    invoice.status === "paid" ? invoice.amountPaidCents : invoice.amountDueCents,
    invoice.currencyCode,
  );
  const dateLabel =
    invoice.status === "paid" ? formatDate(invoice.paidAt) : formatInvoiceDueDate(invoice.dueAt);

  return (
    <tr className="border-border hover:bg-secondary/30 border-b transition-colors last:border-0">
      <td className="px-4 py-3">
        <div className="text-foreground text-sm font-medium">
          {invoice.number ?? invoice.id.slice(0, 8).toUpperCase()}
        </div>
        {invoice.title && (
          <div className="text-muted-foreground max-w-[180px] truncate text-xs">
            {invoice.title}
          </div>
        )}
      </td>
      <td className="text-muted-foreground hidden px-4 py-3 text-sm md:table-cell">
        {invoice.clientName ?? "-"}
      </td>
      <td className="text-foreground px-4 py-3 text-sm font-medium">{amount}</td>
      <td className="px-4 py-3">
        <span
          className={`rounded-pill inline-flex px-2 py-0.5 text-xs font-medium capitalize ${statusStyle}`}
        >
          {statusLabel}
        </span>
        {invoice.isManual && (
          <span className="rounded-pill bg-primary/10 text-primary ml-1.5 inline-flex px-1.5 py-0.5 text-xs font-medium">
            Manual
          </span>
        )}
      </td>
      <td className="text-muted-foreground hidden px-4 py-3 text-xs md:table-cell">{dateLabel}</td>
      <td className="px-4 py-3 text-right">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-7 w-7" disabled={busy}>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            {invoice.invoiceUrl && (
              <DropdownMenuItem asChild>
                <a href={invoice.invoiceUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="mr-2 h-4 w-4" />
                  View Invoice
                </a>
              </DropdownMenuItem>
            )}
            {actions.canMarkSent && (
              <DropdownMenuItem onClick={() => patchAction("mark_sent")}>
                <Send className="mr-2 h-4 w-4" />
                Mark as Sent
              </DropdownMenuItem>
            )}
            {actions.canMarkPaid && (
              <DropdownMenuItem onClick={() => patchAction("mark_paid")}>
                <CheckCircle2 className="mr-2 h-4 w-4" />
                Mark as Paid
              </DropdownMenuItem>
            )}
            {actions.canVoid && (
              <DropdownMenuItem onClick={() => patchAction("void")}>Void Invoice</DropdownMenuItem>
            )}
            {actions.canDelete && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={handleDelete}
                  className="text-destructive focus:text-destructive"
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  );
}
