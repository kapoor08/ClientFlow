"use client";

import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";

import { useEffect, useState } from "react";
import { Download, Eye } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { InvoiceListItem } from "@/core/invoices/entity";
import { INVOICE_STATUS_STYLES as STATUS_STYLES } from "@/core/invoices/entity";
import { formatDate } from "@/utils/date";
import {
  invoiceDisplayLineCents,
  formatInvoiceDueDate,
  invoiceTaxPresentation,
} from "@/utils/invoices";

type InvoiceLineItem = {
  description: string;
  quantity: number;
  unitPriceCents: number;
};

type FullInvoice = InvoiceListItem & {
  lineItems: InvoiceLineItem[] | null;
  notes: string | null;
};

function formatCents(cents: number, currency: string | null) {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: currency ?? "USD",
  });
}

type Props = {
  invoiceId: string | null;
  onClose: () => void;
};

export function InvoiceDetailModal({ invoiceId, onClose }: Props) {
  return invoiceId ? (
    <InvoiceDetailContent key={invoiceId} invoiceId={invoiceId} onClose={onClose} />
  ) : null;
}

function InvoiceDetailContent({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) {
  const [invoice, setInvoice] = useState<FullInvoice | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    workspaceFetch(`/api/invoices/${invoiceId}`, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => {
        if (!controller.signal.aborted) setInvoice(data as FullInvoice);
      })
      .catch(() => {
        if (!controller.signal.aborted) setInvoice(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [invoiceId]);

  const lineItems = invoice?.lineItems ?? [];
  const lineAmounts = lineItems.map(invoiceDisplayLineCents);
  const subtotal = invoice?.subtotalCents ?? lineAmounts.reduce((sum, amount) => sum + amount, 0);
  const tax = invoiceTaxPresentation(invoice ?? {});

  return (
    <Dialog
      open={!!invoiceId}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {loading || !invoice
              ? "Invoice Details"
              : `${invoice.number ?? "Invoice"} - ${invoice.title ?? ""}`}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="space-y-3 pt-1">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-56" />
            <Skeleton className="mt-4 h-24 w-full" />
          </div>
        ) : !invoice ? (
          <p className="text-muted-foreground text-sm">Failed to load invoice.</p>
        ) : (
          <>
            <div className="space-y-4 pt-1">
              {/* Meta row */}
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span
                  className={`rounded-pill inline-flex px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLES[invoice.status] ?? "bg-secondary text-muted-foreground"}`}
                >
                  {invoice.status.replace("_", " ")}
                </span>
                {invoice.isManual && (
                  <span className="rounded-pill bg-primary/10 text-primary inline-flex px-2 py-0.5 text-xs font-semibold">
                    Manual
                  </span>
                )}
                {invoice.clientName && (
                  <span className="text-muted-foreground">{invoice.clientName}</span>
                )}
              </div>

              {/* Dates */}
              <div className="border-border bg-secondary/30 grid grid-cols-3 gap-2 rounded-lg border px-3 py-2.5 text-xs">
                <div>
                  <p className="text-muted-foreground">Created</p>
                  <p className="text-foreground mt-0.5 font-medium">
                    {formatDate(invoice.createdAt)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Due</p>
                  <p className="text-foreground mt-0.5 font-medium">
                    {formatInvoiceDueDate(invoice.dueAt)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Paid</p>
                  <p className="text-foreground mt-0.5 font-medium">{formatDate(invoice.paidAt)}</p>
                </div>
              </div>

              {/* Line items */}
              {lineItems.length > 0 && (
                <div className="border-border overflow-hidden rounded-lg border">
                  <div className="border-border bg-secondary/40 text-muted-foreground grid grid-cols-[1fr_auto_auto] gap-2 border-b px-3 py-2 text-[10px] font-semibold tracking-wide uppercase">
                    <span>Description</span>
                    <span className="text-right">Qty</span>
                    <span className="text-right">Amount</span>
                  </div>
                  {lineItems.map((li, i) => (
                    <div
                      key={i}
                      className={`grid grid-cols-[1fr_auto_auto] gap-2 px-3 py-2.5 text-sm ${i < lineItems.length - 1 ? "border-border border-b" : ""}`}
                    >
                      <span className="text-foreground">{li.description}</span>
                      <span className="text-muted-foreground text-right">{li.quantity}</span>
                      <span className="text-foreground text-right font-medium">
                        {formatCents(lineAmounts[i], invoice.currencyCode)}
                      </span>
                    </div>
                  ))}
                  <div className="border-border bg-secondary/30 flex items-center justify-between border-t px-3 py-2.5">
                    <span className="text-muted-foreground text-xs font-semibold">Subtotal</span>
                    <span className="text-foreground text-sm font-bold">
                      {formatCents(subtotal, invoice.currencyCode)}
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-2 text-sm">
                {tax.rows.map((row) => (
                  <div key={row.label} className="flex justify-between">
                    <span>{row.label}</span>
                    <span>{formatCents(row.amount, invoice.currencyCode)}</span>
                  </div>
                ))}
                {tax.note && <p className="text-muted-foreground text-xs">{tax.note}</p>}
                <div className="flex justify-between font-semibold">
                  <span>Total due</span>
                  <span>
                    {formatCents(invoice.amountDueCents ?? subtotal, invoice.currencyCode)}
                  </span>
                </div>
                {tax.sellerGstin && <p>Seller GSTIN: {tax.sellerGstin}</p>}
                {tax.buyerGstin && <p>Buyer GSTIN: {tax.buyerGstin}</p>}
                {tax.recordedGstin && <p>GSTIN at invoice: {tax.recordedGstin}</p>}
                {tax.hsnSacCode && <p>HSN/SAC: {tax.hsnSacCode}</p>}
              </div>
              {/* Notes */}
              {invoice.notes && (
                <div className="border-border bg-secondary/20 rounded-lg border px-3 py-2.5">
                  <p className="text-muted-foreground mb-1 text-[10px] font-semibold tracking-wide uppercase">
                    Notes
                  </p>
                  <p className="text-foreground text-xs">{invoice.notes}</p>
                </div>
              )}
            </div>
            <DialogFooter className="pt-2">
              <Button
                variant="outline"
                size="sm"
                className="cursor-pointer gap-1.5"
                onClick={() => window.open(`/api/invoices/${invoiceId}/pdf`, "_blank")}
              >
                <Eye size={13} />
                Preview PDF
              </Button>
              <Button variant="outline" size="sm" className="cursor-pointer gap-1.5" asChild>
                <a href={`/api/invoices/${invoiceId}/pdf?download=1`} download>
                  <Download size={13} />
                  Download PDF
                </a>
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
