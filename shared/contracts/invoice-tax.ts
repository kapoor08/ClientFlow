/** Immutable manual-tax snapshot shared by calculation and transport types. */
export type ManualTaxContext = {
  version: 1;
  mode: "none" | "gst18" | "exempt";
  rateBasisPoints: 0 | 1800;
  sellerName: string;
  sellerGstin: string | null;
  sellerStateCode: string | null;
  buyerStateCode: string | null;
  buyerGstin: string | null;
  exemptionReason: string | null;
};
export type InvoiceTaxBreakdown = {
  regime: "intra_state" | "inter_state" | "exempt";
  cgstCents: number;
  sgstCents: number;
  igstCents: number;
  totalTaxCents: number;
  manual?: ManualTaxContext;
};
