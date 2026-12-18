import { customType } from "drizzle-orm/pg-core";
import { encryptStripePlanId, decryptStripePlanId } from "../../lib/billing/stripe-plan-crypto.mjs";

/** Text on disk, plaintext only inside the server's billing operations. */
export function encryptedStripeId(field: string) {
  return customType<{ data: string; driverData: string }>({
    dataType: () => "text",
    toDriver: (value) => encryptStripePlanId(value, field),
    fromDriver: (value) => decryptStripePlanId(value, field),
  })(field);
}
