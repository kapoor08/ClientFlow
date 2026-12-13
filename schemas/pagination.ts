import { z } from "zod";
import {
  DEFAULT_PAGE_SIZE,
  DEFAULT_V1_LIMIT,
  MAX_COLLECTION_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_PAGINATION_OFFSET,
} from "@/config/pagination";

const integer = (minimum: number, maximum: number) => z.number().int().min(minimum).max(maximum);
export function pagePaginationSchema(
  defaultPageSize = DEFAULT_PAGE_SIZE,
  maxPageSize = MAX_COLLECTION_PAGE_SIZE,
) {
  return z
    .object({
      page: integer(1, MAX_PAGINATION_OFFSET + 1).default(1),
      pageSize: integer(1, maxPageSize).default(defaultPageSize),
    })
    .refine(({ page, pageSize }) => (page - 1) * pageSize <= MAX_PAGINATION_OFFSET, {
      message: `Pagination offset must not exceed ${MAX_PAGINATION_OFFSET}.`,
      path: ["page"],
    });
}
export const offsetPaginationSchema = z.object({
  limit: integer(1, MAX_PAGE_SIZE).default(DEFAULT_V1_LIMIT),
  offset: integer(0, MAX_PAGINATION_OFFSET).default(0),
});
/** Reject duplicates and numeric coercions such as decimals, signs, hex and Infinity. */
function queryInteger(params: URLSearchParams, name: string): number | undefined {
  const values = params.getAll(name);
  if (!values.length) return undefined;
  const parsed = z
    .array(z.string().regex(/^(0|[1-9]\d*)$/, `${name} must be a decimal integer.`))
    .length(1)
    .parse(values);
  return z.number().int().parse(Number(parsed[0]));
}
export function parsePagePagination(
  params: URLSearchParams,
  defaultPageSize = DEFAULT_PAGE_SIZE,
  maxPageSize = MAX_PAGE_SIZE,
) {
  return pagePaginationSchema(defaultPageSize, maxPageSize).parse({
    page: queryInteger(params, "page"),
    pageSize: queryInteger(params, "pageSize"),
  });
}
export function parseOffsetPagination(params: URLSearchParams) {
  return offsetPaginationSchema.parse({
    limit: queryInteger(params, "limit"),
    offset: queryInteger(params, "offset"),
  });
}
export function boundedPaginationOptions<T extends { page?: number; pageSize?: number }>(
  options: T,
  defaultPageSize = DEFAULT_PAGE_SIZE,
  maxPageSize = MAX_COLLECTION_PAGE_SIZE,
) {
  return { ...options, ...pagePaginationSchema(defaultPageSize, maxPageSize).parse(options) };
}
/** Invalid SSR query values fall back safely instead of rendering an exception page. */
export function paginationForPage(
  page: unknown,
  pageSize: unknown,
  defaultPageSize = DEFAULT_PAGE_SIZE,
  maxPageSize = MAX_PAGE_SIZE,
) {
  const decimal = (value: unknown) =>
    typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) ? Number(value) : value;
  page = decimal(page);
  pageSize = decimal(pageSize);
  const safeSize = integer(1, maxPageSize).safeParse(pageSize);
  const result = pagePaginationSchema(defaultPageSize, maxPageSize).safeParse({
    page,
    pageSize: safeSize.success ? safeSize.data : defaultPageSize,
  });
  return result.success
    ? result.data
    : { page: 1, pageSize: safeSize.success ? safeSize.data : defaultPageSize };
}
