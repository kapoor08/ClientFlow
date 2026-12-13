import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const billingSearchParamsCache = createSearchParamsCache({
  dateFrom: parseAsString.withDefault(""),
  dateTo: parseAsString.withDefault(""),
  status: parseAsString.withDefault(""),
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(10),
});

export type BillingSearchParams = Awaited<ReturnType<typeof billingSearchParamsCache.parse>>;
