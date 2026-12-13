import type { HttpOptions } from "@/core/infrastructure/http";
import { http } from "@/core/infrastructure";
import type { InvoiceListResponse, ListInvoicesParams } from "./entity";

export async function fetchInvoices(
  params: ListInvoicesParams = {},
  request: Pick<HttpOptions, "signal"> = {},
): Promise<InvoiceListResponse> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const suffix = query.toString();
  return http<InvoiceListResponse>(`/api/invoices${suffix ? `?${suffix}` : ""}`, request);
}
