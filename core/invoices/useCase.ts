"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { fetchInvoices } from "./repository";
import type { InvoiceListResponse, ListInvoicesParams } from "./entity";

export const invoiceKeys = {
  all: ["invoices"] as const,
  list: (params: ListInvoicesParams = {}) => [...invoiceKeys.all, "list", params] as const,
};

export function useInvoices(params: ListInvoicesParams = {}): UseQueryResult<InvoiceListResponse> {
  return useQuery({
    queryKey: invoiceKeys.list(params),
    queryFn: ({ signal }) => fetchInvoices(params, { signal }),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnMount: true,
  });
}
