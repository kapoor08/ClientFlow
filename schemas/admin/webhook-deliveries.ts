import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const adminWebhookDeliveriesSearchParamsCache = createSearchParamsCache({
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(25),
  status: parseAsString.withDefault("exhausted"),
});

export type AdminWebhookDeliveriesSearchParams = ReturnType<
  typeof adminWebhookDeliveriesSearchParamsCache.parse
>;
