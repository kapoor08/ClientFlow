import { boundedPaginationOptions } from "@/schemas/pagination";
import "server-only";

import { and, count, desc, eq, or, sql, getTableName } from "drizzle-orm";
import { db } from "@/server/db/client";
import { billingWebhookEvents, billingEventEffects, platformAdminActions } from "@/db/schema";
import { processBillingEvent } from "@/server/billing/event-processor";
import { buildPaginationMeta, paginationOffset, type PaginatedResult } from "@/utils/pagination";

export type BillingWebhookEventRow = {
  id: string;
  eventId: string;
  eventType: string;
  receivedAt: Date;
  processedAt: Date | null;
  processingError: string | null;
  processingState: string;
  leaseExpiresAt: Date | null;
  pendingEffects: number;
  uncertainEffects: number;
};

type ListOptions = {
  status?: "failed" | "processed" | "all";
  page?: number;
  pageSize?: number;
};
// Drizzle strips Column qualification in single-table SELECT projections.
// Keep the outer correlation as identifiers so subqueries cannot bind their own id.
const outerReceiptId = sql`${sql.identifier(getTableName(billingWebhookEvents))}.${sql.identifier(billingWebhookEvents.id.name)}`;

/**
 * The default attention view includes failed/interrupted work, legacy receipts
 * and uncertain notification dispatches. Billing completion and effects are
 * separate states; retrying an event never resends an uncertain effect.
 */
export async function listBillingWebhookEvents(
  opts: ListOptions = {},
): Promise<PaginatedResult<BillingWebhookEventRow>> {
  opts = boundedPaginationOptions(opts, 25);
  const { status = "failed", page = 1, pageSize = 25 } = opts;

  const where =
    status === "failed"
      ? and(
          eq(billingWebhookEvents.provider, "stripe"),
          or(
            eq(billingWebhookEvents.processingState, "failed"),
            eq(billingWebhookEvents.processingState, "deferred"),
            eq(billingWebhookEvents.processingState, "legacy_review"),
            and(
              eq(billingWebhookEvents.processingState, "processing"),
              sql`${billingWebhookEvents.leaseExpiresAt} <= clock_timestamp()`,
            ),
            sql`exists (select 1 from ${billingEventEffects} where ${billingEventEffects.eventRowId} = ${outerReceiptId} and (${billingEventEffects.state} = 'uncertain' or (${billingEventEffects.state} = 'dispatching' and ${billingEventEffects.leaseExpiresAt} <= clock_timestamp())))`,
          ),
        )
      : status === "processed"
        ? and(
            eq(billingWebhookEvents.provider, "stripe"),
            eq(billingWebhookEvents.processingState, "completed"),
          )
        : eq(billingWebhookEvents.provider, "stripe");

  const [{ total }] = await db
    .select({ total: count(billingWebhookEvents.id) })
    .from(billingWebhookEvents)
    .where(where);

  const pagination = buildPaginationMeta(total, page, pageSize);

  const rows = await db
    .select({
      id: billingWebhookEvents.id,
      eventId: billingWebhookEvents.eventId,
      eventType: billingWebhookEvents.eventType,
      receivedAt: billingWebhookEvents.receivedAt,
      processedAt: billingWebhookEvents.processedAt,
      processingError: billingWebhookEvents.processingError,
      processingState: billingWebhookEvents.processingState,
      leaseExpiresAt: billingWebhookEvents.leaseExpiresAt,
      pendingEffects: sql<number>`(select count(*)::int from ${billingEventEffects} where ${billingEventEffects.eventRowId} = ${outerReceiptId} and ${billingEventEffects.state} = 'pending')`,
      uncertainEffects: sql<number>`(select count(*)::int from ${billingEventEffects} where ${billingEventEffects.eventRowId} = ${outerReceiptId} and (${billingEventEffects.state} = 'uncertain' or (${billingEventEffects.state} = 'dispatching' and ${billingEventEffects.leaseExpiresAt} <= clock_timestamp())))`,
    })
    .from(billingWebhookEvents)
    .where(where)
    .orderBy(desc(billingWebhookEvents.receivedAt))
    .limit(pagination.pageSize)
    .offset(paginationOffset(pagination.page, pagination.pageSize));

  return { data: rows, pagination };
}

/**
 * Administrative retry uses exactly the live receiver's fenced processor.
 * Completed, active and legacy-review receipts cannot be forced through it.
 */
export async function replayBillingWebhookEvent(
  rowId: string,
  adminUserId: string,
): Promise<{ replayed: boolean; reason?: string }> {
  const result = await processBillingEvent(rowId);
  if (result.state !== "completed")
    return {
      replayed: false,
      reason: result.state === "already_completed" ? "already_processed" : result.state,
    };
  await db.insert(platformAdminActions).values({
    id: crypto.randomUUID(),
    platformAdminUserId: adminUserId,
    action: "replay_billing_webhook_event",
    entityType: "billing_webhook_event",
    entityId: rowId,
    afterSnapshot: { result: "completed" },
  });
  return { replayed: true };
}
