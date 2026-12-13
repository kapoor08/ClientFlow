import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const filesSearchParamsCache = createSearchParamsCache({
  q: parseAsString.withDefault(""),
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(20),
  sort: parseAsString.withDefault(""),
  order: parseAsString.withDefault("asc"),
  dateFrom: parseAsString.withDefault(""),
  dateTo: parseAsString.withDefault(""),
  projectId: parseAsString.withDefault(""),
});

export type FilesSearchParams = Awaited<ReturnType<typeof filesSearchParamsCache.parse>>;
