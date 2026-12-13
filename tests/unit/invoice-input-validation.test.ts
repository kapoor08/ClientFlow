// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  createInvoiceSchema,
  updateInvoiceSchema,
  invoiceActionSchema,
  calculateInvoiceTotal,
  calculateInvoiceLineCents,
  parseInvoicePrice,
  MAX_INVOICE_CENTS,
  MANUAL_INVOICE_CURRENCIES,
} from "@/schemas/invoices";
import { invoicePdfDisposition } from "@/server/invoices/pdf-filename";
import { formatInvoiceDueDate } from "@/utils/invoices";
const line = { description: "Work", quantity: 1, unitPriceCents: 100 };
const valid = { clientId: "client", title: "Work", lineItems: [line] };
describe("CF-033 invoice contract", () => {
  it.each([null, [], true, 42, "invoice"])("rejects envelope %j", (value) =>
    expect(createInvoiceSchema.safeParse(value).success).toBe(false),
  );
  it.each([
    { title: 4 },
    { title: " " },
    { title: "x".repeat(201) },
    { title: "a\0b" },
    { clientId: null },
    { clientId: "" },
    { clientId: "x".repeat(201) },
    { notes: {} },
    { notes: "x".repeat(10001) },
    { notes: "a\0b" },
    { number: 42 },
    { number: null },
    { number: "x".repeat(65) },
    { number: "A\nB" },
    { currencyCode: "JPY" },
    { currencyCode: "KWD" },
    { currencyCode: "ZZZ" },
    { currencyCode: 42 },
    { dueAt: null },
    { dueAt: "today" },
    { dueAt: "2026-02-30" },
    { dueAt: "2025-02-29" },
    { dueAt: "2026-01-01T12:00:00" },
    { dueAt: "1800-01-01" },
    { lineItems: [] },
    { lineItems: {} },
    { lineItems: Array.from({ length: 101 }, () => line) },
    { organizationId: "foreign" },
    { amountDueCents: 1 },
    { isManual: false },
    { status: "paid" },
  ])("rejects malformed create fields %j", (patch) =>
    expect(createInvoiceSchema.safeParse({ ...valid, ...patch }).success).toBe(false),
  );
  it.each([
    { description: 4 },
    { description: " " },
    { description: "x".repeat(1001) },
    { quantity: 0 },
    { quantity: -1 },
    { quantity: NaN },
    { quantity: Infinity },
    { quantity: "2" },
    { quantity: 0.0001 },
    { quantity: 1.0001 },
    { quantity: 1000001 },
    { unitPriceCents: -1 },
    { unitPriceCents: 0.5 },
    { unitPriceCents: NaN },
    { unitPriceCents: Infinity },
    { unitPriceCents: "100" },
    { unitPriceCents: 2147483648 },
    { quantity: 1000000, unitPriceCents: MAX_INVOICE_CENTS },
    { extra: true },
  ])("rejects malformed line fields %j", (patch) =>
    expect(
      createInvoiceSchema.safeParse({ ...valid, lineItems: [{ ...line, ...patch }] }).success,
    ).toBe(false),
  );
  it("normalizes text and currency without coercing money", () => {
    expect(
      createInvoiceSchema.parse({
        ...valid,
        title: "  Work  ",
        currencyCode: " eur ",
        lineItems: [{ ...line, description: "  Work  " }],
      }),
    ).toMatchObject({ title: "Work", currencyCode: "EUR", lineItems: [line] });
  });
  it.each(MANUAL_INVOICE_CURRENCIES)(
    "supports configured hundredths currency %s",
    (currencyCode) => {
      expect(createInvoiceSchema.safeParse({ ...valid, currencyCode }).success).toBe(true);
    },
  );
  it.each(["2024-02-29", "2026-11-26T10:30:00Z", "2026-11-26T16:00:00+05:30", ""])(
    "accepts explicit due date %s",
    (dueAt) => expect(createInvoiceSchema.safeParse({ ...valid, dueAt }).success).toBe(true),
  );
  it.each([
    {},
    { number: "NEW" },
    { currencyCode: "USD" },
    { status: "refunded" },
    { title: null },
    { lineItems: [] },
    { action: "mark_paid" },
    { amountDueCents: 100 },
  ])("rejects unsupported update %j", (value) =>
    expect(updateInvoiceSchema.safeParse(value).success).toBe(false),
  );
  it("permits bounded partial edits and explicit clearing", () => {
    expect(updateInvoiceSchema.parse({ notes: null, dueAt: null })).toEqual({
      notes: null,
      dueAt: null,
    });
    expect(updateInvoiceSchema.parse({ title: "Updated" })).toEqual({ title: "Updated" });
  });
  it.each([
    { action: "mark_paid", lineItems: [line] },
    { action: "unknown" },
    { action: null },
    { action: "void", status: "draft" },
  ])("rejects ambiguous action %j", (value) =>
    expect(invoiceActionSchema.safeParse(value).success).toBe(false),
  );
});
describe("exact whole-cent arithmetic", () => {
  it.each([
    [0.005, 100, 1],
    [0.004, 100, 0],
    [0.015, 100, 2],
    [1.005, 100, 101],
    [0.1, 15, 2],
    [1.001, 1, 1],
  ])("rounds %s × %s cents to %s", (quantity, unitPriceCents, expected) => {
    expect(calculateInvoiceLineCents({ ...line, quantity, unitPriceCents })).toBe(expected);
  });
  it("sums rounded lines rather than rounding the aggregate", () => {
    expect(
      calculateInvoiceTotal([
        { ...line, quantity: 0.005 },
        { ...line, quantity: 0.005 },
      ]),
    ).toBe(2);
  });
  it("accepts the exact database integer boundary and zero prices", () => {
    expect(calculateInvoiceTotal([{ ...line, unitPriceCents: MAX_INVOICE_CENTS }])).toBe(
      MAX_INVOICE_CENTS,
    );
    expect(calculateInvoiceTotal([{ ...line, unitPriceCents: 0 }])).toBe(0);
  });
  it("rejects aggregate overflow even if each line fits", () => {
    expect(() =>
      calculateInvoiceTotal([
        { ...line, unitPriceCents: MAX_INVOICE_CENTS },
        { ...line, unitPriceCents: 1 },
      ]),
    ).toThrow();
  });
  it.each([
    ["0", 0],
    ["0.29", 29],
    ["1.01", 101],
    ["21474836.47", MAX_INVOICE_CENTS],
    ["1.005", NaN],
    ["21474836.48", NaN],
    ["1e2", NaN],
    ["-1", NaN],
    ["", NaN],
  ])("converts decimal input %s without float rounding", (text, cents) => {
    expect(parseInvoicePrice(text as string)).toBe(cents);
  });
});
describe("safe PDF filenames", () => {
  it("formats a due date by its UTC day regardless of the host timezone", () => {
    expect(formatInvoiceDueDate("2026-11-26T00:00:00Z")).toBe("Nov 26, 2026");
    expect(formatInvoiceDueDate("2026-11-26T23:59:00Z", true)).toBe("November 26, 2026");
    expect(formatInvoiceDueDate("invalid")).toBe("-");
  });
  it.each([
    "INV-0001",
    'A"; filename="evil',
    "測試 🧾",
    "../invoice\\file",
    "A\r\nInjected: header",
    "bad\ud800name",
  ])("encodes filename %j into a valid header", (label) => {
    const header = invoicePdfDisposition(label, true);
    expect(() => new Response(null, { headers: { "Content-Disposition": header } })).not.toThrow();
    expect(header).toMatch(/^attachment; filename="[A-Za-z0-9._ -]+"; filename\*=UTF-8''/);
    expect(header).not.toMatch(/[\r\n]/);
  });
  it("retains UTF-8 labels with an ASCII fallback for inline PDFs", () => {
    const header = invoicePdfDisposition("測試", false);
    expect(header).toMatch(/^inline;/);
    expect(header).toContain(encodeURIComponent("測試"));
  });
});
