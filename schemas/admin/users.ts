import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const adminUsersSearchParamsCache = createSearchParamsCache({
  q: parseAsString.withDefault(""),
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(20),
  sort: parseAsString.withDefault(""),
  order: parseAsString.withDefault("desc"),
  verified: parseAsString.withDefault(""),
  platformAdmin: parseAsString.withDefault(""),
});

export type AdminUsersSearchParams = ReturnType<typeof adminUsersSearchParamsCache.parse>;
