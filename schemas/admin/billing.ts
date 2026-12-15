import { parsePageNumber, parsePageSize } from "@/utils/pagination-search";
import { z } from "zod";
import { createSearchParamsCache, parseAsString } from "nuqs/server";

export const adminBillingSearchParamsCache = createSearchParamsCache({
  q: parseAsString.withDefault(""),
  page: parsePageNumber.withDefault(1),
  pageSize: parsePageSize.withDefault(20),
  status: parseAsString.withDefault(""),
  plan: parseAsString.withDefault(""),
  cycle: parseAsString.withDefault(""),
});

export type AdminBillingSearchParams = ReturnType<typeof adminBillingSearchParamsCache.parse>;

// ── Mutation schemas ──────────────────────────────────────────────────────────

export const billingOperationReasonSchema = z
  .string()
  .trim()
  .min(3, "Reason is required.")
  .max(500);

export const extendTrialSchema = z.object({
  subscriptionId: z.string().min(1),
  days: z.coerce.number().int().min(1, "Must extend by at least 1 day.").max(365),
  reason: billingOperationReasonSchema,
});
export type ExtendTrialValues = z.infer<typeof extendTrialSchema>;

export const changePlanSchema = z.object({
  subscriptionId: z.string().min(1),
  newPlanId: z.string().min(1, "Select a plan."),
  reason: billingOperationReasonSchema,
});
export type ChangePlanValues = z.infer<typeof changePlanSchema>;

export const refundInvoiceSchema = z.object({
  invoiceId: z.string().min(1),
  amountCents: z.coerce.number().int().min(1).optional(),
  reason: z.enum(["duplicate", "fraudulent", "requested_by_customer"]).optional(),
});
export type RefundInvoiceValues = z.infer<typeof refundInvoiceSchema>;
