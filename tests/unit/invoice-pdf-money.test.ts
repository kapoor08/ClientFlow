// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { isValidElement } from "react";
import type { InvoicePDFData } from "@/server/invoices";
vi.mock("@react-pdf/renderer", () => ({
  Document: "Document",
  Page: "Page",
  Text: "Text",
  View: "View",
  Image: "Image",
  StyleSheet: { create: (styles: unknown) => styles },
}));
import { InvoicePDFDocument } from "@/components/invoices/InvoicePDFDocument";
import { createManualTaxContext, calculateManualTax } from "@/lib/billing/manual-invoice-tax";
function text(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(text).join("|");
  if (isValidElement<{ children?: unknown }>(value)) return text(value.props.children);
  return "";
}
function data(overrides: Partial<InvoicePDFData["invoice"]> = {}): InvoicePDFData {
  return {
    orgName: "Workspace",
    currencyCode: "USD",
    logoUrl: null,
    invoice: {
      id: "invoice",
      number: "INV-0001",
      title: "Work",
      status: "draft",
      isManual: true,
      clientId: null,
      clientName: null,
      lineItems: [
        { description: "First", quantity: 0.005, unitPriceCents: 100 },
        { description: "Second", quantity: 0.005, unitPriceCents: 100 },
      ],
      notes: null,
      amountDueCents: 2,
      amountPaidCents: 0,
      currencyCode: "USD",
      invoiceUrl: null,
      dueAt: null,
      paidAt: null,
      sentAt: null,
      createdAt: new Date("2026-11-26"),
      clientContactEmail: null,
      clientContactPhone: null,
      ...overrides,
    },
  };
}
describe("CF-033 PDF monetary consistency", () => {
  it.each(["27", "29"])(
    "renders the persisted GST snapshot for supply %s despite live seller changes",
    (buyerStateCode) => {
      const fields = calculateManualTax(
        10000,
        "INR",
        createManualTaxContext({ mode: "gst18", buyerStateCode }, "INR", {
          name: "Original seller",
          gstLegalName: null,
          gstin: "27AAACR5055K1Z5",
          gstStateCode: "27",
        }),
      );
      const document = data({
        ...fields,
        currencyCode: "INR",
        lineItems: [{ description: "Work", quantity: 1, unitPriceCents: 10000 }],
      });
      document.currencyCode = "INR";
      document.orgName = "Changed live seller";
      const content = text(InvoicePDFDocument({ data: document }));
      expect(content).toContain("Original seller");
      expect(content).not.toContain("Changed live seller");
      expect(content).toContain("27AAACR5055K1Z5");
      expect(content).toContain("998314");
      expect(content).toContain(buyerStateCode === "27" ? "CGST (9%)" : "IGST (18%)");
      expect(content).toContain("118.00");
    },
  );
  it("shows rounded lines and a total matching the persisted per-line sum", () => {
    const content = text(InvoicePDFDocument({ data: data() }));
    expect(content.match(/\$0\.01/g)).toHaveLength(2);
    expect(content.match(/\$0\.02/g)).toHaveLength(2);
  });
  it("uses the stored invoice amount for provider invoices without manual lines", () => {
    expect(
      text(
        InvoicePDFDocument({
          data: data({ isManual: false, lineItems: null, amountDueCents: 12345 }),
        }),
      ),
    ).toContain("$123.45");
  });
  it("does not reject retained legacy precision while using its recorded total", () => {
    expect(
      text(
        InvoicePDFDocument({
          data: data({
            lineItems: [{ description: "Legacy", quantity: 1.00001, unitPriceCents: 100 }],
            amountDueCents: 321,
          }),
        }),
      ),
    ).toContain("$3.21");
  });
});
