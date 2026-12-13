import { z } from "zod";
import { isValidGstin, SAAS_HSN_SAC_CODE } from "./india-gst";
import type { InvoiceTaxBreakdown, ManualTaxContext } from "@/shared/contracts/invoice-tax";
export type { InvoiceTaxBreakdown, ManualTaxContext } from "@/shared/contracts/invoice-tax";

const state = z
  .string()
  .trim()
  .regex(/^(0[1-9]|[1-9][0-9])$/, "Use a two-digit state code.");
const gstin = z.string().trim().toUpperCase().refine(isValidGstin, "Enter a valid GSTIN format.");
const supply = { buyerStateCode: state, buyerGstin: gstin.optional() };
export const invoiceTaxInputSchema = z
  .discriminatedUnion("mode", [
    z.strictObject({ mode: z.literal("none") }),
    z.strictObject({ mode: z.literal("gst18"), ...supply }),
    z.strictObject({
      mode: z.literal("exempt"),
      ...supply,
      reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .refine(
          (value) => !value.includes("\0"),
          "Exemption reason cannot contain a null character.",
        ),
    }),
  ])
  .refine(
    (value) =>
      value.mode === "none" ||
      !value.buyerGstin ||
      value.buyerGstin.startsWith(value.buyerStateCode),
    "Buyer GSTIN and state code must agree.",
  );
export type InvoiceTaxInput = z.infer<typeof invoiceTaxInputSchema>;
export type InvoiceTaxFields = {
  subtotalCents: number;
  amountDueCents: number;
  taxBreakdown: InvoiceTaxBreakdown;
  gstinAtInvoice: string | null;
  hsnSacCode: string | null;
};
const contextSchema = z
  .strictObject({
    version: z.literal(1),
    mode: z.enum(["none", "gst18", "exempt"]),
    rateBasisPoints: z.union([z.literal(0), z.literal(1800)]),
    sellerName: z.string().min(1).max(1000),
    sellerGstin: gstin.nullable(),
    sellerStateCode: state.nullable(),
    buyerStateCode: state.nullable(),
    buyerGstin: gstin.nullable(),
    exemptionReason: z.string().min(1).max(500).nullable(),
  })
  .refine(
    (c) =>
      c.rateBasisPoints === (c.mode === "gst18" ? 1800 : 0) &&
      (c.sellerGstin === null
        ? c.sellerStateCode === null
        : c.sellerGstin.startsWith(c.sellerStateCode ?? "!")) &&
      (c.mode === "none"
        ? c.buyerStateCode === null && c.buyerGstin === null && c.exemptionReason === null
        : c.sellerGstin !== null &&
          c.sellerStateCode !== null &&
          c.buyerStateCode !== null &&
          (!c.buyerGstin || c.buyerGstin.startsWith(c.buyerStateCode))) &&
      (c.mode === "exempt" ? c.exemptionReason !== null : c.exemptionReason === null),
  );
export class ManualTaxValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManualTaxValidationError";
  }
}
const maximum = 2147483647;
export function createManualTaxContext(
  input: InvoiceTaxInput,
  currency: string,
  seller: {
    name: string;
    gstin: string | null;
    gstStateCode: string | null;
    gstLegalName: string | null;
  },
): ManualTaxContext {
  const registration = seller.gstin?.trim().toUpperCase() || null;
  const validRegistration =
    registration && isValidGstin(registration) && state.safeParse(registration.slice(0, 2)).success
      ? registration
      : null;
  if (input.mode !== "none") {
    if (currency !== "INR")
      throw new ManualTaxValidationError("The supported GST policy requires INR.");
    if (!validRegistration)
      throw new ManualTaxValidationError(
        "Configure a valid seller GSTIN before applying GST or declaring an exemption.",
      );
    if (seller.gstStateCode && seller.gstStateCode !== validRegistration.slice(0, 2))
      throw new ManualTaxValidationError("Seller GSTIN and configured state code do not agree.");
  }
  return {
    version: 1,
    mode: input.mode,
    rateBasisPoints: input.mode === "gst18" ? 1800 : 0,
    sellerName: seller.gstLegalName?.trim() || seller.name,
    sellerGstin: validRegistration,
    sellerStateCode: validRegistration?.slice(0, 2) ?? null,
    buyerStateCode: input.mode === "none" ? null : input.buyerStateCode,
    buyerGstin: input.mode === "none" ? null : (input.buyerGstin ?? null),
    exemptionReason: input.mode === "exempt" ? input.reason : null,
  };
}
export function calculateManualTax(
  subtotalCents: number,
  currency: string,
  context: ManualTaxContext,
): InvoiceTaxFields {
  if (!contextSchema.safeParse(context).success)
    throw new ManualTaxValidationError(
      "The stored tax snapshot requires review before editing this draft.",
    );
  if (!Number.isInteger(subtotalCents) || subtotalCents < 0 || subtotalCents > maximum)
    throw new ManualTaxValidationError("Invoice subtotal exceeds the supported range.");
  if (context.mode !== "none" && currency !== "INR")
    throw new ManualTaxValidationError("The supported GST policy requires INR.");
  const tax =
    context.mode === "gst18"
      ? Number((BigInt(subtotalCents) * BigInt(1800) + BigInt(5000)) / BigInt(10000))
      : 0;
  const intra = context.mode === "gst18" && context.sellerStateCode === context.buyerStateCode;
  const cgst = intra
    ? Number((BigInt(subtotalCents) * BigInt(900) + BigInt(5000)) / BigInt(10000))
    : 0;
  const total = subtotalCents + tax;
  if (total > maximum)
    throw new ManualTaxValidationError(
      "Invoice total including tax exceeds the supported maximum.",
    );
  return {
    subtotalCents,
    amountDueCents: total,
    gstinAtInvoice: context.sellerGstin,
    hsnSacCode: context.mode === "none" ? null : SAAS_HSN_SAC_CODE,
    taxBreakdown: {
      regime: context.mode !== "gst18" ? "exempt" : intra ? "intra_state" : "inter_state",
      cgstCents: cgst,
      sgstCents: intra ? tax - cgst : 0,
      igstCents: intra ? 0 : tax,
      totalTaxCents: tax,
      manual: context,
    },
  };
}
