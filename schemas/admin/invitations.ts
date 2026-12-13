import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const adminInvitationsSearchParamsCache = createSearchParamsCache({
  q: parseAsString.withDefault(""),
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(20),
  status: parseAsString.withDefault(""),
});

export type AdminInvitationsSearchParams = ReturnType<
  typeof adminInvitationsSearchParamsCache.parse
>;
