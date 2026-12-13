import "server-only";
import type Stripe from "stripe";
import { and, eq, isNull, or, sql, asc } from "drizzle-orm";
import { db } from "@/server/db/client";
import { billingWebhookEvents as events, billingEventEffects as effects } from "@/db/schema";
import { prepareBillingEvent } from "./event-handlers";
import { billingResourceClaims as resources } from "@/db/schema";
import {
  billingResourceKey,
  claimBillingResource,
  DeferredBillingEvent,
  releaseBillingResource,
  resourceOwnership,
} from "./event-ordering";

export type BillingProcessingResult = {
  state: "completed" | "already_completed" | "active" | "legacy_review" | "failed" | "not_found";
  rowId?: string;
};
/** Only called with a signature-verified provider event. Existing payload is authoritative. */
export async function receiveBillingEvent(event: Stripe.Event): Promise<BillingProcessingResult> {
  await db
    .insert(events)
    .values({
      id: crypto.randomUUID(),
      provider: "stripe",
      eventId: event.id,
      eventType: event.type,
      payload: event as unknown as Record<string, unknown>,
      processingState: "pending",
    })
    .onConflictDoNothing({ target: [events.provider, events.eventId] });
  const [row] = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.provider, "stripe"), eq(events.eventId, event.id)))
    .limit(1);
  return row ? processBillingEvent(row.id) : { state: "not_found" };
}
export async function processBillingEvent(rowId: string): Promise<BillingProcessingResult> {
  const token = crypto.randomUUID();
  const [owned] = await db
    .update(events)
    .set({
      processingState: "processing",
      claimToken: token,
      leaseExpiresAt: sql`clock_timestamp() + interval '5 minutes'`,
      attempts: sql`${events.attempts} + 1`,
      processingError: null,
    })
    .where(
      and(
        eq(events.id, rowId),
        eq(events.provider, "stripe"),
        isNull(events.processedAt),
        or(
          sql`${events.processingState} in ('pending', 'failed', 'deferred')`,
          and(
            eq(events.processingState, "processing"),
            sql`${events.leaseExpiresAt} <= clock_timestamp()`,
          ),
        ),
      ),
    )
    .returning({
      id: events.id,
      eventId: events.eventId,
      eventType: events.eventType,
      payload: events.payload,
    });
  if (!owned) {
    const [row] = await db
      .select({ state: events.processingState, processedAt: events.processedAt })
      .from(events)
      .where(and(eq(events.id, rowId), eq(events.provider, "stripe")))
      .limit(1);
    if (!row) return { state: "not_found" };
    if (row.processedAt || row.state === "completed") return { state: "already_completed", rowId };
    return { state: row.state === "legacy_review" ? "legacy_review" : "active", rowId };
  }
  const ownership = and(
    eq(events.id, rowId),
    eq(events.claimToken, token),
    eq(events.processingState, "processing"),
    isNull(events.processedAt),
  );
  let submitted = false;
  let resourceKey: string | undefined;
  let resourceClaimed = false;
  try {
    const event = owned.payload as unknown as Stripe.Event;
    if (
      !event ||
      event.id !== owned.eventId ||
      event.type !== owned.eventType ||
      !event.data?.object ||
      !Number.isSafeInteger(event.created) ||
      event.created < 0
    )
      throw new Error("Stored event is invalid.");
    resourceKey = billingResourceKey(event);
    let stale = false;
    if (resourceKey) {
      const resource = await claimBillingResource(resourceKey, token);
      resourceClaimed = true;
      stale = resource.lastEventCreated !== null && event.created < resource.lastEventCreated;
    }
    // Same-second subscription snapshots are reconciled from Stripe while
    // holding this lease; Stripe event IDs are never used as temporal versions.
    const work = stale ? { queries: [], effects: [] } : await prepareBillingEvent(event);
    const outbox = work.effects.length
      ? [
          db.insert(effects).values(
            work.effects.map((payload, index) => ({
              id: `${rowId}:${index}`,
              eventRowId: rowId,
              payload,
              state: "pending",
            })),
          ),
        ]
      : [];
    submitted = true;
    await db.batch([
      db.execute(
        sql`with owned as (select ${events.id} from ${events} where ${ownership} and ${events.leaseExpiresAt} > clock_timestamp() for update) select 1 / count(*)::integer as ownership from owned`,
      ),
      ...(resourceKey
        ? [
            db.execute(
              sql`with owned as (select ${resources.resourceKey} from ${resources} where ${resourceOwnership(resourceKey, token)} and ${resources.leaseExpiresAt} > clock_timestamp() for update) select 1 / count(*)::integer as ownership from owned`,
            ),
          ]
        : []),
      ...work.queries,
      ...outbox,
      ...(resourceKey
        ? [
            db
              .update(resources)
              .set({
                claimToken: null,
                leaseExpiresAt: null,
                ...(!stale ? { lastEventCreated: event.created } : {}),
              })
              .where(resourceOwnership(resourceKey, token)),
          ]
        : []),
      db
        .update(events)
        .set({
          processingState: "completed",
          processedAt: sql`clock_timestamp()`,
          processingError: null,
          claimToken: null,
          leaseExpiresAt: null,
        })
        .where(ownership),
    ]);
    return { state: "completed", rowId };
  } catch (error) {
    // After submission the result may have committed despite a missing HTTP ack.
    // Keep ownership until expiry; a retry reads completion or safely takes over.
    if (!submitted) {
      if (resourceKey && resourceClaimed) await releaseBillingResource(resourceKey, token);
      await db
        .update(events)
        .set({
          processingState: error instanceof DeferredBillingEvent ? "deferred" : "failed",
          processingError:
            error instanceof DeferredBillingEvent
              ? error.message
              : "Billing event preparation failed.",
          claimToken: null,
          leaseExpiresAt: null,
        })
        .where(ownership);
    }
    return { state: "failed", rowId };
  }
}
/** Bounded recovery; every candidate must acquire the same fenced claim as live/admin work. */
export async function recoverBillingEvents(limit = 10) {
  const candidates = await db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        eq(events.provider, "stripe"),
        isNull(events.processedAt),
        or(
          sql`${events.processingState} in ('pending', 'failed', 'deferred')`,
          and(
            eq(events.processingState, "processing"),
            sql`${events.leaseExpiresAt} <= clock_timestamp()`,
          ),
        ),
      ),
    )
    .orderBy(asc(events.attempts), asc(events.receivedAt))
    .limit(Math.min(Math.max(limit, 1), 50));
  for (const row of candidates) await processBillingEvent(row.id);
  return { examined: candidates.length };
}
