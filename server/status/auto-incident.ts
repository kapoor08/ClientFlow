import "server-only";
import { revalidatePath } from "next/cache";
import { dispatchIncidentEmails } from "./notifications";
import { logger } from "@/server/observability/logger";
import type { LifecycleChange } from "./probe-lifecycle";

/** Only the transaction winner publishes each committed transition. Provider
 * idempotency is keyed by timeline update and subscriber. Fanout remains
 * best-effort; this is not a durable notification outbox. */
export async function publishLifecycleChanges(changes: LifecycleChange[]) {
  for (const change of changes) {
    try {
      revalidatePath("/admin/status/incidents");
      revalidatePath("/status");
      revalidatePath("/status/history");
      revalidatePath(`/status/incidents/${change.slug}`);
      await dispatchIncidentEmails({
        incidentId: change.incidentId,
        kind: change.kind,
        updateBody: change.body,
        updateId: change.updateId,
      });
    } catch (error) {
      logger.error("status.auto_incident.failed", error, { incidentId: change.incidentId });
    }
  }
}
