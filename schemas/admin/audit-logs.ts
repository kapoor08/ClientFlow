import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const adminAuditLogsSearchParamsCache = createSearchParamsCache({
  q: parseAsString.withDefault(""),
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(20),
  entityType: parseAsString.withDefault(""),
  source: parseAsString.withDefault(""),
  actor: parseAsString.withDefault(""),
  dateFrom: parseAsString.withDefault(""),
  dateTo: parseAsString.withDefault(""),
});

export type AdminAuditLogsSearchParams = ReturnType<typeof adminAuditLogsSearchParamsCache.parse>;
