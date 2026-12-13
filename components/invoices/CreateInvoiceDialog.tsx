"use client";

import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DatePicker } from "@/components/form";
import { InvoiceClientPicker, type InvoiceClientOption } from "./InvoiceClientPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createInvoiceSchema,
  calculateInvoiceTotal,
  parseInvoicePrice,
  MANUAL_INVOICE_CURRENCIES,
  MAX_INVOICE_LINES,
} from "@/schemas/invoices";
import { formatCurrency } from "@/utils/currency";
import {
  invoiceTaxInputSchema,
  createManualTaxContext,
  calculateManualTax,
  type InvoiceTaxInput,
} from "@/lib/billing/manual-invoice-tax";

type Props = {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
  defaultCurrencyCode?: string;
  taxSeller?: {
    name: string;
    gstin: string | null;
    gstStateCode: string | null;
    gstLegalName: string | null;
  };
};

const EMPTY_LINE_ITEM = {
  description: "",
  quantity: "1",
  price: "0",
};

export function CreateInvoiceDialog({
  open,
  onClose,
  onCreated,
  defaultCurrencyCode = "USD",
  taxSeller,
}: Props) {
  const initialCurrency =
    MANUAL_INVOICE_CURRENCIES.find((code) => code === defaultCurrencyCode.trim().toUpperCase()) ??
    "";
  const [currencyCode, setCurrencyCode] = useState(initialCurrency);
  const [taxMode, setTaxMode] = useState<InvoiceTaxInput["mode"]>("none");
  const [buyerStateCode, setBuyerStateCode] = useState("");
  const [buyerGstin, setBuyerGstin] = useState("");
  const [exemptionReason, setExemptionReason] = useState("");
  const taxInput =
    taxMode === "none"
      ? { mode: "none" as const }
      : {
          mode: taxMode,
          buyerStateCode,
          buyerGstin: buyerGstin.trim() || undefined,
          ...(taxMode === "exempt" ? { reason: exemptionReason } : {}),
        };
  const [selectedClient, setSelectedClient] = useState<InvoiceClientOption | null>(null);
  const clientId = selectedClient?.id ?? "";
  const [title, setTitle] = useState("");
  const [number, setNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [dueAt, setDueAt] = useState<Date | undefined>(undefined);
  const [draftLines, setLineItems] = useState([{ ...EMPTY_LINE_ITEM }]);
  const lineItems = draftLines.map((line) => ({
    description: line.description,
    quantity: line.quantity.trim() ? Number(line.quantity) : NaN,
    unitPriceCents: parseInvoicePrice(line.price),
  }));
  const [saving, setSaving] = useState(false);

  function addLine() {
    setLineItems((prev) => [...prev, { ...EMPTY_LINE_ITEM }]);
  }

  function removeLine(idx: number) {
    setLineItems((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateLine<K extends keyof typeof EMPTY_LINE_ITEM>(
    idx: number,
    field: K,
    value: (typeof EMPTY_LINE_ITEM)[K],
  ) {
    setLineItems((prev) => prev.map((li, i) => (i === idx ? { ...li, [field]: value } : li)));
  }

  let total: number | null = null;
  let subtotal: number | null = null;
  let taxAmount: number | null = null;
  let taxError: string | null = null;
  try {
    subtotal = calculateInvoiceTotal(
      lineItems.map((line) => ({ ...line, description: line.description || "Preview" })),
    );
    const validatedTax = invoiceTaxInputSchema.parse(taxInput);
    const calculated = calculateManualTax(
      subtotal,
      currencyCode,
      createManualTaxContext(
        validatedTax,
        currencyCode,
        taxSeller ?? { name: "Seller", gstin: null, gstStateCode: null, gstLegalName: null },
      ),
    );
    total = calculated.amountDueCents;
    taxAmount = calculated.taxBreakdown.totalTaxCents;
  } catch (error) {
    if (taxMode !== "none")
      taxError = error instanceof Error ? error.message : "Check the tax treatment.";
  }

  function reset() {
    setSelectedClient(null);
    setTitle("");
    setNumber("");
    setNotes("");
    setDueAt(undefined);
    setCurrencyCode(initialCurrency);
    setTaxMode("none");
    setBuyerStateCode("");
    setBuyerGstin("");
    setExemptionReason("");
    setLineItems([{ ...EMPTY_LINE_ITEM }]);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId) {
      toast.error("Select a client.");
      return;
    }
    if (!title.trim()) {
      toast.error("Title is required.");
      return;
    }
    const parsed = createInvoiceSchema.safeParse({
      clientId,
      title,
      number: number.trim() || undefined,
      notes,
      dueAt: dueAt
        ? `${dueAt.getFullYear()}-${String(dueAt.getMonth() + 1).padStart(2, "0")}-${String(dueAt.getDate()).padStart(2, "0")}`
        : undefined,
      currencyCode,
      lineItems,
      tax: taxInput,
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Check invoice input.");
      return;
    }
    if (taxError) {
      toast.error("Check the seller registration, supply state and tax treatment.");
      return;
    }

    setSaving(true);
    try {
      const res = await workspaceFetch("/api/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.error ?? "Failed to create invoice.");
      }

      toast.success("Invoice created.");
      reset();
      onCreated();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create invoice.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-x-hidden overflow-y-auto p-6 sm:max-w-3xl lg:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create Invoice</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5 pt-1">
          {/* Client + Title row */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <InvoiceClientPicker
                value={selectedClient}
                enabled={open}
                disabled={saving}
                onChange={(value) => {
                  if (value?.id !== clientId) {
                    setBuyerStateCode("");
                    setBuyerGstin("");
                    setExemptionReason("");
                  }
                  setSelectedClient(value);
                }}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="inv-number">Invoice # (auto if blank)</Label>
              <Input
                id="inv-number"
                placeholder="INV-0001"
                value={number}
                maxLength={64}
                aria-describedby="inv-number-help"
                onChange={(e) => setNumber(e.target.value)}
              />
              <p id="inv-number-help" className="text-muted-foreground text-xs">
                Assigned once and never reused. Leave blank for the next automatic number.
              </p>
            </div>
          </div>

          {/* Due date + Notes */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="inv-currency">Currency *</Label>
              <Select value={currencyCode} onValueChange={setCurrencyCode}>
                <SelectTrigger id="inv-currency">
                  <SelectValue placeholder="Choose invoice currency" />
                </SelectTrigger>
                <SelectContent>
                  {MANUAL_INVOICE_CURRENCIES.map((code) => (
                    <SelectItem key={code} value={code}>
                      {code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!initialCurrency && (
                <p className="text-muted-foreground text-xs">
                  Choose a supported two-decimal currency for this invoice.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-due">Due Date</Label>
              <DatePicker value={dueAt} onChange={setDueAt} placeholder="Select due date" />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="inv-tax">Tax treatment</Label>
            <Select
              value={taxMode}
              onValueChange={(value) => setTaxMode(value as InvoiceTaxInput["mode"])}
            >
              <SelectTrigger id="inv-tax">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No GST applied</SelectItem>
                <SelectItem value="gst18">INR service GST (18%)</SelectItem>
                <SelectItem value="exempt">INR exemption (declared)</SelectItem>
              </SelectContent>
            </Select>
            {taxMode !== "none" && (
              <>
                <p className="text-muted-foreground text-xs">
                  Uses the configured seller registration and SAC 998314 service policy. Enter
                  tax-exclusive unit prices and confirm the supply state and treatment for this
                  invoice.
                </p>
                <Label htmlFor="inv-supply-state">Supply state code</Label>
                <Input
                  id="inv-supply-state"
                  value={buyerStateCode}
                  onChange={(event) => setBuyerStateCode(event.target.value)}
                  maxLength={2}
                />
                <Label htmlFor="inv-buyer-gstin">Buyer GSTIN (optional)</Label>
                <Input
                  id="inv-buyer-gstin"
                  value={buyerGstin}
                  onChange={(event) => setBuyerGstin(event.target.value.toUpperCase())}
                  maxLength={15}
                />
                {taxMode === "exempt" && (
                  <>
                    <Label htmlFor="inv-exemption">Exemption reason</Label>
                    <Input
                      id="inv-exemption"
                      value={exemptionReason}
                      onChange={(event) => setExemptionReason(event.target.value)}
                      maxLength={500}
                    />
                  </>
                )}
                {taxError && (
                  <p className="text-destructive text-xs">
                    Configure a valid seller GSTIN, select INR and provide a valid supply state and
                    tax treatment.
                  </p>
                )}
              </>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="inv-title">Title *</Label>
            <Input
              id="inv-title"
              placeholder="e.g. Web Design - March 2026"
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>

          {/* Line items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Line Items *</Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={addLine}
                disabled={draftLines.length >= MAX_INVOICE_LINES}
                className="cursor-pointer"
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                Add line
              </Button>
            </div>

            <div className="border-border overflow-hidden rounded-lg border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-border bg-secondary/50 border-b">
                    <th className="text-muted-foreground px-3 py-2 text-left text-xs font-semibold">
                      Description
                    </th>
                    <th className="text-muted-foreground w-20 px-3 py-2 text-left text-xs font-semibold">
                      Qty
                    </th>
                    <th className="text-muted-foreground w-28 px-3 py-2 text-left text-xs font-semibold">
                      Unit Price
                    </th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {draftLines.map((li, idx) => (
                    <tr key={idx} className="border-border border-b last:border-0">
                      <td className="px-3 py-2">
                        <Input
                          placeholder="Service description"
                          value={li.description}
                          maxLength={1000}
                          onChange={(e) => updateLine(idx, "description", e.target.value)}
                          className="h-8"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min="0.001"
                          max="1000000"
                          step="0.001"
                          aria-label={`Quantity ${idx + 1}`}
                          value={li.quantity}
                          onChange={(e) => updateLine(idx, "quantity", e.target.value)}
                          className="h-8 w-20"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="0.00"
                          aria-label={`Unit price ${idx + 1}`}
                          value={li.price}
                          onChange={(e) => updateLine(idx, "price", e.target.value)}
                          className="h-8 w-28"
                        />
                      </td>
                      <td className="px-3 py-2">
                        {lineItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeLine(idx)}
                            className="text-muted-foreground hover:text-destructive cursor-pointer transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="text-foreground text-right text-sm font-semibold">
              {taxMode !== "none" && subtotal !== null && (
                <div>Subtotal: {formatCurrency(subtotal, currencyCode || "INR")}</div>
              )}
              {taxMode !== "none" && taxAmount !== null && (
                <div>GST: {formatCurrency(taxAmount, currencyCode || "INR")}</div>
              )}
              Total: {currencyCode && total !== null ? formatCurrency(total, currencyCode) : "—"}
            </div>
            <p className="text-muted-foreground text-xs">
              Quantities support three decimals. Each line is rounded half-up to a whole cent.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="inv-notes">Notes</Label>
            <Textarea
              id="inv-notes"
              placeholder="Payment terms, bank details, etc."
              value={notes}
              maxLength={10000}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={saving}
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button type="submit" className="cursor-pointer" disabled={saving}>
              {saving ? "Creating…" : "Create Invoice"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
