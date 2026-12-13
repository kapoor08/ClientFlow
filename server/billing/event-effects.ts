import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { billingEventEffects as effects } from "@/db/schema";
import {
  onInvoiceAvailable,
  onPaymentFailed,
  onSubscriptionChanged,
} from "@/server/email/triggers";
import { dispatchWebhookEvent } from "@/server/webhooks/dispatch";
import { captureServerEvent } from "@/lib/analytics/server";
import type { BillingEffect } from "./event-plan";

async function dispatch(effect: BillingEffect) {
  switch (effect.kind) {
    case "subscription_changed":
      return onSubscriptionChanged(effect.input);
    case "invoice_available":
      return onInvoiceAvailable(effect.input);
    case "payment_failed":
      return onPaymentFailed(effect.input);
    case "webhook":
      return dispatchWebhookEvent(effect.organizationId, effect.event, effect.payload);
    case "analytics":
      return captureServerEvent(effect.input);
    default:
      throw new Error("Unknown billing effect.");
  }
}
/** At most one automatic dispatch attempt per durable effect. An ambiguous
 * enqueue/send is quarantined for reconciliation, never automatically resent.
 * Existing downstream queue/provider retry policies remain their own boundary.
 */
export async function drainBillingEffects(eventRowId?: string, limit = 10) {
  await db
    .update(effects)
    .set({ state: "uncertain", lastError: "Interrupted dispatch requires reconciliation." })
    .where(
      and(eq(effects.state, "dispatching"), sql`${effects.leaseExpiresAt} <= clock_timestamp()`),
    );
  const candidates = await db
    .select({ id: effects.id })
    .from(effects)
    .where(
      and(
        eq(effects.state, "pending"),
        eventRowId ? eq(effects.eventRowId, eventRowId) : undefined,
      ),
    )
    .orderBy(asc(effects.createdAt), asc(effects.id))
    .limit(Math.min(Math.max(limit, 1), 50));
  for (const candidate of candidates) {
    const token = crypto.randomUUID();
    const [owned] = await db
      .update(effects)
      .set({
        state: "dispatching",
        claimToken: token,
        leaseExpiresAt: sql`clock_timestamp() + interval '5 minutes'`,
      })
      .where(and(eq(effects.id, candidate.id), eq(effects.state, "pending")))
      .returning({ payload: effects.payload });
    if (!owned) continue;
    const ownership = and(
      eq(effects.id, candidate.id),
      eq(effects.state, "dispatching"),
      eq(effects.claimToken, token),
    );
    try {
      const payload = owned.payload as BillingEffect;
      if (!payload || typeof payload !== "object") throw new Error("Invalid billing effect.");
      await dispatch(payload);
      await db
        .update(effects)
        .set({
          state: "dispatched",
          dispatchedAt: sql`clock_timestamp()`,
          lastError: null,
          claimToken: null,
          leaseExpiresAt: null,
        })
        .where(ownership);
    } catch {
      // Includes a successful send whose completion acknowledgement was lost.
      await db
        .update(effects)
        .set({ state: "uncertain", lastError: "Dispatch outcome requires reconciliation." })
        .where(ownership);
    }
  }
  return { examined: candidates.length };
}
