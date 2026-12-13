import { describe, it, expect } from "vitest";
import {
  calculateInvoiceLineCents,
  calculateInvoiceTotal,
  type ManualInvoiceLineItem,
} from "@/schemas/invoices";
import { formatCurrency } from "@/utils/currency";
describe("production invoice calculations", () => {
  it("totals production line items in cents", () => {
    const items: ManualInvoiceLineItem[] = [
      { description: "Development", quantity: 8, unitPriceCents: 15000 },
      { description: "Design", quantity: 4, unitPriceCents: 10000 },
      { description: "Testing", quantity: 2, unitPriceCents: 8000 },
    ];
    expect(calculateInvoiceTotal(items)).toBe(176000);
    expect(calculateInvoiceLineCents(items[0])).toBe(120000);
  });
  it("rounds each fractional line half-up before summing", () => {
    const line = { description: "Fractional work", quantity: 0.5, unitPriceCents: 1 };
    expect(calculateInvoiceLineCents(line)).toBe(1);
    expect(calculateInvoiceTotal([line, line])).toBe(2);
    expect(calculateInvoiceLineCents({ ...line, quantity: 0.333, unitPriceCents: 100 })).toBe(33);
  });
  it.each([
    { items: [] },
    { items: [{ description: "Invalid", quantity: -1, unitPriceCents: 100 }] },
    { items: [{ description: "Invalid", quantity: 1, unitPriceCents: 1.5 }] },
  ])("rejects invalid invoice input instead of returning a replica total: %j", ({ items }) => {
    expect(() => calculateInvoiceTotal(items)).toThrow();
  });
});
describe("production currency display", () => {
  it.each([
    [0, "$0.00"],
    [199, "$1.99"],
    [10050, "$100.50"],
    [1000000, "$10,000.00"],
  ] as const)("formats %s cents as %s", (cents, expected) => {
    expect(formatCurrency(cents, "USD")).toBe(expected);
  });
  it("uses the selected currency and the production missing-value policy", () => {
    expect(formatCurrency(199, "EUR")).toBe("€1.99");
    expect(formatCurrency(null, "USD")).toBe("-");
  });
});
// Numbering and transitions are DB/service contracts; see business-contracts.test.ts.
