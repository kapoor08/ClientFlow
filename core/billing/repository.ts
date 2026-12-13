import type { HttpOptions } from "@/core/infrastructure/http";
import { http } from "@/core/infrastructure";
import type { BillingContext } from "./entity";

export async function fetchBillingContext(
  request: Pick<HttpOptions, "signal"> = {},
): Promise<BillingContext> {
  return http<BillingContext>("/api/billing", request);
}
