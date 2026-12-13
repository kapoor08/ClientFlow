export { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "@/config/pagination";
import { MAX_COLLECTION_PAGE_SIZE, MAX_PAGINATION_OFFSET } from "@/config/pagination";
import { pagePaginationSchema } from "@/schemas/pagination";

import type { PaginationMeta } from "@/shared/contracts/pagination";
export type { PaginationMeta } from "@/shared/contracts/pagination";

export type PaginatedResult<T> = {
  data: T[];
  pagination: PaginationMeta;
};

export function buildPaginationMeta(
  total: number,
  page: number,
  pageSize: number,
  maxPageSize = MAX_COLLECTION_PAGE_SIZE,
): PaginationMeta {
  const { page: safePage, pageSize: safePageSize } = pagePaginationSchema(10, maxPageSize).parse({
    page,
    pageSize,
  });
  const count = Number(total);
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid pagination total.");
  const pageCount = Math.min(
    Math.max(1, Math.ceil(count / safePageSize)),
    Math.floor(MAX_PAGINATION_OFFSET / safePageSize) + 1,
  );

  return {
    page: safePage,
    pageSize: safePageSize,
    total: count,
    pageCount,
    hasNextPage: safePage < pageCount,
    hasPreviousPage: safePage > 1,
  };
}

export function paginationOffset(
  page: number,
  pageSize: number,
  maxPageSize = MAX_COLLECTION_PAGE_SIZE,
): number {
  const valid = pagePaginationSchema(10, maxPageSize).parse({ page, pageSize });
  return (valid.page - 1) * valid.pageSize;
}
