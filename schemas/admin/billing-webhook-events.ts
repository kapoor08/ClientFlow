import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const adminBillingWebhookEventsSearchParamsCache = createSearchParamsCache({
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(25),
  status: parseAsString.withDefault("failed"),
});

export type AdminBillingWebhookEventsSearchParams = ReturnType<
  typeof adminBillingWebhookEventsSearchParamsCache.parse
>;
