export type BillingHistoryLimit =
  | "scan_limit"
  | "time_limit"
  | "cursor_stalled"
  | "provider_unavailable"
  | "mapping_limit"
  | "unlinked"
  | "invalid_response";

/** Pagination totals count available matches; only totalIsExact certifies the selected history. */
export type BillingInvoiceHistory = {
  source: "stripe" | "database";
  coverage: "complete" | "partial";
  totalIsExact: boolean;
  limitations: BillingHistoryLimit[];
  requests: number;
  scanned: number;
  asOf: string;
};

export function billingHistoryNotice(history?: BillingInvoiceHistory): string | null {
  if (!history || history.coverage === "complete") return null;
  if (history.source === "database")
    return history.limitations.includes("unlinked")
      ? "Showing stored billing records. Live billing history is not linked and these records may be incomplete."
      : "Live billing history is unavailable. Showing stored billing records, which may be incomplete.";
  return "Some billing history could not be loaded. Only available matches are shown. Try a narrower date range or reload.";
}
