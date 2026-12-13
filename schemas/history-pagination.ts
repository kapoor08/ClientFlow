import { z } from "zod";

export const historyTimestampSchema = z
  .string()
  .regex(/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/)
  .refine((value) => {
    const date = new Date(value + "Z");
    return (
      Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === value.slice(0, 19)
    );
  });
export const ticketStreamPositionSchema = z.strictObject({
  at: historyTimestampSchema,
  id: z
    .string()
    .min(1)
    .max(256)
    .refine((value) => value.trim() === value && !value.includes("\0")),
});
export type TicketStreamPosition = z.infer<typeof ticketStreamPositionSchema>;
export const DEFAULT_HISTORY_PAGE_SIZE = 50;
export const MAX_HISTORY_PAGE_SIZE = 100;
export const historyPaginationSchema = z.strictObject({
  limit: z.number().int().min(1).max(MAX_HISTORY_PAGE_SIZE).default(DEFAULT_HISTORY_PAGE_SIZE),
  cursor: z
    .string()
    .min(1)
    .max(2048)
    .regex(/^[A-Za-z0-9_-]+$/)
    .nullish(),
});
export type HistoryOptions = z.input<typeof historyPaginationSchema>;
export type HistoryPageInfo = { hasMore: boolean; nextCursor: string | null };
export type HistoryPage<T> = { items: T[]; pageInfo: HistoryPageInfo };
export function parseHistoryPagination(params: URLSearchParams): HistoryOptions {
  for (const key of ["limit", "cursor"])
    if (params.getAll(key).length > 1)
      throw new z.ZodError([{ code: "custom", path: [key], message: "Use one pagination value." }]);
  const value = params.get("limit");
  if (value !== null && !/^[1-9]\d*$/.test(value))
    throw new z.ZodError([
      { code: "custom", path: ["limit"], message: "Use a positive integer limit." },
    ]);
  return historyPaginationSchema.parse({
    limit: value === null ? undefined : Number(value),
    cursor: params.get("cursor"),
  });
}
export function parseHistorySearchParams(
  values: Record<string, string | string[] | undefined>,
): HistoryOptions {
  const params = new URLSearchParams();
  for (const key of ["limit", "cursor"]) {
    const value = values[key];
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value])
      params.append(key, item);
  }
  return parseHistoryPagination(params);
}
