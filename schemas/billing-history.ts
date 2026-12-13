import { z } from "zod";
export const billingHistoryFiltersSchema = z
  .object({
    dateFrom: z.date().optional(),
    dateTo: z.date().optional(),
    status: z.enum(["draft", "open", "paid", "void", "uncollectible"]).optional(),
  })
  .refine((v) => !v.dateFrom || !v.dateTo || v.dateFrom <= v.dateTo, {
    message: "The start date must not follow the end date.",
    path: ["dateTo"],
  });
