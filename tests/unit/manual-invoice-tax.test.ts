// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  invoiceTaxInputSchema,
  createManualTaxContext,
  calculateManualTax,
} from "@/lib/billing/manual-invoice-tax";
import { calculateGstFromGross } from "@/lib/billing/india-gst";
import { invoiceTaxPresentation } from "@/utils/invoices";
const seller = {
  name: "Seller",
  gstLegalName: "Registered Seller",
  gstin: "27AAACR5055K1Z5",
  gstStateCode: "27",
};
describe("CF-035 explicit manual tax policy", () => {
  it.each(["USD", "INR", "EUR"])(
    "stores explicit no-GST treatment for %s without declaring legal exemption",
    (currency) => {
      const fields = calculateManualTax(
        10000,
        currency,
        createManualTaxContext({ mode: "none" }, currency, seller),
      );
      expect(fields).toMatchObject({
        subtotalCents: 10000,
        amountDueCents: 10000,
        hsnSacCode: null,
        taxBreakdown: { totalTaxCents: 0, manual: { mode: "none", rateBasisPoints: 0 } },
      });
      expect(invoiceTaxPresentation(fields).rows).toEqual([
        { label: "GST not applied", amount: 0 },
      ]);
    },
  );
  it.each([
    ["27", "intra_state", 900, 900, 0],
    ["29", "inter_state", 0, 0, 1800],
  ])(
    "captures %s supply and its exact split",
    (buyerStateCode, regime, cgstCents, sgstCents, igstCents) => {
      const fields = calculateManualTax(
        10000,
        "INR",
        createManualTaxContext(
          { mode: "gst18", buyerStateCode: String(buyerStateCode) },
          "INR",
          seller,
        ),
      );
      expect(fields).toMatchObject({
        subtotalCents: 10000,
        amountDueCents: 11800,
        gstinAtInvoice: seller.gstin,
        hsnSacCode: "998314",
        taxBreakdown: {
          regime,
          cgstCents,
          sgstCents,
          igstCents,
          totalTaxCents: 1800,
          manual: { sellerName: "Registered Seller", sellerStateCode: "27", buyerStateCode },
        },
      });
    },
  );
  it("requires an explicit exemption reason and persists it with zero tax", () => {
    const input = invoiceTaxInputSchema.parse({
      mode: "exempt",
      buyerStateCode: "29",
      reason: "Reviewed exemption",
    });
    const fields = calculateManualTax(10000, "INR", createManualTaxContext(input, "INR", seller));
    expect(fields).toMatchObject({
      amountDueCents: 10000,
      taxBreakdown: {
        regime: "exempt",
        totalTaxCents: 0,
        manual: { exemptionReason: "Reviewed exemption" },
      },
    });
    expect(invoiceTaxPresentation(fields).rows[0].label).toBe("GST exemption (declared)");
  });
  it.each([
    { mode: "gst18" },
    { mode: "gst18", buyerStateCode: "00" },
    { mode: "gst18", buyerStateCode: "AA" },
    { mode: "gst18", buyerStateCode: "27", buyerGstin: "bad" },
    { mode: "gst18", buyerStateCode: "27", buyerGstin: "29AAACR5055K1Z5" },
    { mode: "gst18", buyerStateCode: "27", rate: 1 },
    { mode: "exempt", buyerStateCode: "27", reason: "" },
    { mode: "exempt", buyerStateCode: "27", reason: "bad\0reason" },
    { mode: "none", sellerGstin: "forged" },
  ])("rejects ambiguous or client-calculated policy %j", (input) => {
    expect(invoiceTaxInputSchema.safeParse(input).success).toBe(false);
  });
  it.each([
    { ...seller, gstin: null },
    { ...seller, gstin: "invalid" },
    { ...seller, gstStateCode: "29" },
  ])("rejects invalid seller settings %j", (source) => {
    expect(() =>
      createManualTaxContext({ mode: "gst18", buyerStateCode: "27" }, "INR", source),
    ).toThrow();
  });
  it("rejects GST for another currency and does not infer registration for no-GST invoices", () => {
    expect(() =>
      createManualTaxContext({ mode: "gst18", buyerStateCode: "27" }, "USD", seller),
    ).toThrow();
    expect(
      createManualTaxContext({ mode: "none" }, "USD", { ...seller, gstin: "invalid" }).sellerGstin,
    ).toBeNull();
  });
  it("uses the frozen policy rather than later configuration", () => {
    const context = createManualTaxContext({ mode: "gst18", buyerStateCode: "27" }, "INR", seller);
    const newer = {
      ...seller,
      gstin: "29AAACR5055K1Z5",
      gstStateCode: "29",
      gstLegalName: "Changed",
    };
    expect(calculateManualTax(20000, "INR", context).taxBreakdown).toMatchObject({
      regime: "intra_state",
      manual: { sellerName: "Registered Seller", sellerStateCode: "27" },
    });
    expect(
      createManualTaxContext({ mode: "gst18", buyerStateCode: "27" }, "INR", newer).sellerStateCode,
    ).toBe("29");
  });
  it("rejects altered policy versions or rates instead of silently recalculating", () => {
    const context = createManualTaxContext({ mode: "gst18", buyerStateCode: "27" }, "INR", seller);
    expect(() => calculateManualTax(100, "INR", { ...context, rateBasisPoints: 0 })).toThrow();
  });
  it("includes tax in integer overflow admission and handles zero/odd paise", () => {
    const context = createManualTaxContext({ mode: "gst18", buyerStateCode: "27" }, "INR", seller);
    expect(() => calculateManualTax(2147483647, "INR", context)).toThrow();
    expect(calculateManualTax(0, "INR", context).amountDueCents).toBe(0);
    const odd = calculateManualTax(3, "INR", context);
    expect(odd.taxBreakdown.cgstCents + odd.taxBreakdown.sgstCents).toBe(1);
    expect(odd.amountDueCents).toBe(4);
  });
  it("does not fabricate tax rows for legacy records without snapshots", () => {
    expect(invoiceTaxPresentation({})).toMatchObject({
      rows: [],
      note: "Tax snapshot unavailable for this invoice.",
    });
  });
  it("renders recorded provider GSTIN without assigning an inferred seller role", () => {
    expect(
      invoiceTaxPresentation({
        gstinAtInvoice: seller.gstin,
        subtotalCents: 3,
        amountDueCents: 3,
        taxBreakdown: {
          regime: "inter_state",
          cgstCents: 0,
          sgstCents: 0,
          igstCents: 1,
          totalTaxCents: 1,
        },
      }),
    ).toMatchObject({
      sellerGstin: null,
      recordedGstin: seller.gstin,
      note: "The recorded tax breakdown differs from the invoice total and requires review.",
    });
  });
  it("preserves gross-inclusive provider receipts across rounding boundaries", () => {
    for (let grossCents = 0; grossCents < 500; grossCents++)
      for (const buyerStateCode of ["27", "29"]) {
        const result = calculateGstFromGross({ grossCents, sellerStateCode: "27", buyerStateCode });
        expect(result.subtotalCents + result.totalTaxCents).toBe(grossCents);
        expect(result.cgstCents + result.sgstCents + result.igstCents).toBe(result.totalTaxCents);
        expect(result.grandTotalCents).toBe(grossCents);
      }
  });
});
