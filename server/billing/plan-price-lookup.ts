import "server-only";
import { db } from "@/server/db/client";
import { plans } from "@/db/schema";

/** Randomized ciphertext cannot be compared with SQL equality. The small global
 * plan catalog is decrypted server-side; no plaintext lookup column is stored. */
export async function findPlanByStripePriceId(priceId: string) {
  const catalog = await db
    .select({
      id: plans.id,
      code: plans.code,
      monthly: plans.stripeMonthlyPriceId,
      yearly: plans.stripeYearlyPriceId,
    })
    .from(plans);
  return catalog.find((plan) => plan.monthly === priceId || plan.yearly === priceId);
}
