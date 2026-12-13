import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const adminWebhooksSearchParamsCache = createSearchParamsCache({
  q: parseAsString.withDefault(""),
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(20),
  status: parseAsString.withDefault(""),
});

export type AdminWebhooksSearchParams = ReturnType<typeof adminWebhooksSearchParamsCache.parse>;
