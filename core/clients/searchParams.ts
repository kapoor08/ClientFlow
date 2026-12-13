import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const clientsSearchParamsCache = createSearchParamsCache({
  q: parseAsString.withDefault(""),
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(10),
  sort: parseAsString.withDefault(""),
  order: parseAsString.withDefault("asc"),
  status: parseAsString.withDefault(""),
  dateFrom: parseAsString.withDefault(""),
  dateTo: parseAsString.withDefault(""),
});

export type ClientsSearchParams = ReturnType<typeof clientsSearchParamsCache.parse>;
