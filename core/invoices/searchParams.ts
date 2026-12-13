import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { DEFAULT_PAGE_SIZE } from "@/config/pagination";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const invoicesSearchParamsCache = createSearchParamsCache({
  q: parseAsString.withDefault(""),
  status: parseAsString.withDefault(""),
  sort: parseAsString.withDefault(""),
  order: parseAsString.withDefault("desc"),
  dateFrom: parseAsString.withDefault(""),
  dateTo: parseAsString.withDefault(""),
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(DEFAULT_PAGE_SIZE),
});
