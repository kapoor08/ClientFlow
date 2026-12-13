import "server-only";
import { randomUUID } from "node:crypto";
import { logger } from "@/server/observability/logger";

type AuthEmailTemplate = "reset_password" | "verify_email" | "sign_in_otp";

/** Log only fixed diagnostics: mail results/errors can contain bearer credentials. */
export async function deliverAuthEmail(template: AuthEmailTemplate, send: () => Promise<unknown>) {
  const deliveryId = randomUUID();
  try {
    const result = await send();
    const response =
      result && typeof result === "object"
        ? (result as { delivered?: unknown; reason?: unknown })
        : null;
    const status =
      response?.delivered === true
        ? "provider_accepted"
        : response?.reason === "queued"
          ? "queued"
          : "not_delivered";
    const context = { template, status, deliveryId };
    if (status === "not_delivered") logger.warn("auth.email.delivery", context);
    else logger.info("auth.email.delivery", context);
  } catch {
    // Do not pass provider messages, causes, stacks, recipients or mail parameters to the logger.
    logger.warn("auth.email.delivery", { template, status: "failed", deliveryId });
  }
}
