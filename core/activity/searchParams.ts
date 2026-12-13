import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const activitySearchParamsCache = createSearchParamsCache({
  q: parseAsString.withDefault(""),
  entityType: parseAsString.withDefault(""),
  dateFrom: parseAsString.withDefault(""),
  dateTo: parseAsString.withDefault(""),
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(10),
});

export type ActivitySearchParams = Awaited<ReturnType<typeof activitySearchParamsCache.parse>>;
