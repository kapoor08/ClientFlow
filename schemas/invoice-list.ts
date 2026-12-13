import { z } from "zod";
import { parsePagePagination } from "@/schemas/pagination";
import { INVOICE_SORT_KEYS } from "@/shared/contracts/invoices";

const date = z
  .union([z.iso.date(), z.iso.datetime({ offset: true })])
  .transform((value) => new Date(value));
const filters = z
  .object({
    q: z.string().max(500).default(""),
    status: z.string().max(64).optional(),
    clientId: z.string().max(200).optional(),
    sort: z.enum(INVOICE_SORT_KEYS).optional(),
    order: z.enum(["asc", "desc"]).default("desc"),
    dateFrom: date.optional(),
    dateTo: date.optional(),
  })
  .refine((value) => !value.dateFrom || !value.dateTo || value.dateFrom <= value.dateTo, {
    message: "dateFrom must not be after dateTo.",
    path: ["dateTo"],
  });

export function parseInvoiceListQuery(params: URLSearchParams) {
  const value = (key: string) => {
    const values = z.array(z.string()).max(1).parse(params.getAll(key));
    return values[0] || undefined;
  };
  const { q, ...options } = filters.parse(
    Object.fromEntries(
      ["q", "status", "clientId", "sort", "order", "dateFrom", "dateTo"].map((key) => [
        key,
        value(key),
      ]),
    ),
  );
  return { ...parsePagePagination(params), ...options, query: q };
}
