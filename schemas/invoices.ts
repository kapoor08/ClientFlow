import { z } from "zod";
import { invoiceTaxInputSchema } from "@/lib/billing/manual-invoice-tax";

export const MAX_INVOICE_CENTS = 2147483647;
export const MAX_INVOICE_LINES = 100;
// All use two decimal places, matching the application's hundredths storage model.
export const MANUAL_INVOICE_CURRENCIES = [
  "USD",
  "EUR",
  "GBP",
  "CAD",
  "AUD",
  "CHF",
  "CNY",
  "INR",
  "SGD",
  "AED",
  "MXN",
  "BRL",
  "NOK",
  "SEK",
  "DKK",
  "ZAR",
  "HKD",
  "NZD",
  "THB",
] as const;
export const invoiceCurrencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .pipe(
    z.enum(MANUAL_INVOICE_CURRENCIES, {
      error: "Choose a supported two-decimal invoice currency.",
    }),
  );
const text = (max: number) =>
  z
    .string({ error: "Enter text for this field." })
    .max(max, `Use at most ${max} characters.`)
    .refine((value) => !value.includes("\0"), "Text cannot contain a null character.");
const requiredText = (max: number, label: string) =>
  text(max)
    .transform((value) => value.trim())
    .pipe(z.string().min(1, `${label} is required.`).max(max));
const clientId = text(200)
  .min(1)
  .refine((value) => value.trim().length > 0, "A client is required.");
const number = z
  .string()
  .trim()
  .max(64)
  .refine(
    (value) =>
      !Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127),
    "Invoice number cannot contain control characters.",
  )
  .optional();
export const invoiceLineItemSchema = z.strictObject({
  description: requiredText(1000, "Line description"),
  quantity: z
    .number({ error: "Enter a finite quantity." })
    .min(0.001, "Quantity must be at least 0.001.")
    .max(1_000_000, "Quantity cannot exceed 1,000,000.")
    .refine(
      (value) => /^\d+(?:\.\d{1,3})?$/.test(String(value)),
      "Quantity must have at most three decimal places.",
    ),
  unitPriceCents: z
    .number({ error: "Enter a unit price with at most two decimal places." })
    .int("Unit price must use whole cents.")
    .min(0, "Unit price cannot be negative.")
    .max(MAX_INVOICE_CENTS, "Unit price exceeds the supported maximum."),
});
export type ManualInvoiceLineItem = z.infer<typeof invoiceLineItemSchema>;

/** Positive decimal quantities are represented exactly in thousandths. Round each line half-up. */
function roundedLineCents(item: ManualInvoiceLineItem): bigint {
  const [whole, fraction = ""] = String(item.quantity).split(".");
  const thousandths = BigInt(whole) * BigInt(1000) + BigInt(fraction.padEnd(3, "0"));
  return (thousandths * BigInt(item.unitPriceCents) + BigInt(500)) / BigInt(1000);
}
const lines = z
  .array(invoiceLineItemSchema)
  .min(1, "Add at least one line item.")
  .max(MAX_INVOICE_LINES, "An invoice can contain at most 100 line items.")
  .superRefine((items, ctx) => {
    // Numeric field validation must pass before conversion to BigInt.
    if (items.some((item) => !invoiceLineItemSchema.safeParse(item).success)) return;
    let total = BigInt(0);
    for (const item of items) total += roundedLineCents(item);
    if (total > BigInt(MAX_INVOICE_CENTS))
      ctx.addIssue({ code: "custom", message: "Invoice total exceeds the supported maximum." });
  });
export function calculateInvoiceTotal(items: unknown): number {
  return Number(
    lines.parse(items).reduce((total, item) => total + roundedLineCents(item), BigInt(0)),
  );
}
export function calculateInvoiceLineCents(item: unknown): number {
  return calculateInvoiceTotal([item]);
}
// Date-only values mean UTC midnight; timestamps must carry Z or an explicit offset.
const date = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).refine((value) => {
  const timestamp = new Date(value).getTime();
  return (
    Number.isFinite(timestamp) &&
    timestamp >= Date.UTC(1900, 0, 1) &&
    timestamp <= Date.UTC(9999, 11, 31, 23, 59, 59, 999)
  );
}, "Due date must be a valid date between 1900 and 9999.");
const dueAt = z.union([date, z.literal("")]);
export const createInvoiceSchema = z.strictObject({
  clientId,
  title: requiredText(200, "Invoice title"),
  number,
  currencyCode: invoiceCurrencySchema.optional(),
  lineItems: lines,
  notes: text(10_000).optional(),
  dueAt: dueAt.optional(),
  tax: invoiceTaxInputSchema.optional(),
});
export const updateInvoiceSchema = z
  .strictObject({
    clientId: clientId.optional(),
    title: requiredText(200, "Invoice title").optional(),
    lineItems: lines.optional(),
    notes: text(10_000).nullable().optional(),
    dueAt: dueAt.nullable().optional(),
    tax: invoiceTaxInputSchema.optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "Provide at least one editable field.",
  );
export const invoiceActionSchema = z.strictObject({
  action: z.enum(["mark_paid", "mark_sent", "void"]),
});
export type InvoiceFormValues = z.input<typeof createInvoiceSchema>;

/** Decimal input is converted without binary floating-point rounding (e.g. 1.005 is rejected). */
export function parseInvoicePrice(value: string): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.split(".");
  if (whole.length > 8) return NaN;
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return cents <= MAX_INVOICE_CENTS ? cents : NaN;
}
