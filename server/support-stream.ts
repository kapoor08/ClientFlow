import "server-only";
import { and, asc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { dbForTenant } from "@/server/db/tenant-db";
import { supportTicketMessages } from "@/db/schema";
import { user } from "@/db/auth-schema";
import { MAX_HISTORY_PAGE_SIZE } from "@/schemas/history-pagination";

import type { TicketStreamPosition } from "@/schemas/history-pagination";
export type { TicketStreamPosition } from "@/schemas/history-pagination";
/** Trusted adapter only: authenticate the principal before selecting a scope. */
export async function readTicketStreamBatch(
  ticketId: string,
  scope: { kind: "portal"; organizationId: string } | { kind: "admin" },
  since: Date,
  after?: TicketStreamPosition,
) {
  const scopedDb = scope.kind === "portal" ? dbForTenant(scope.organizationId) : db;
  const rows = await scopedDb
    .select({
      id: supportTicketMessages.id,
      authorName: user.name,
      authorRole: supportTicketMessages.authorRole,
      body: supportTicketMessages.body,
      createdAt: supportTicketMessages.createdAt,
      __cursorAt: sql<string>`to_char(${supportTicketMessages.createdAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`,
    })
    .from(supportTicketMessages)
    .leftJoin(user, eq(user.id, supportTicketMessages.authorUserId))
    .where(
      and(
        eq(supportTicketMessages.ticketId, ticketId),
        after
          ? sql`(${supportTicketMessages.createdAt},${supportTicketMessages.id}) > (${after.at}::timestamp,${after.id})`
          : gte(supportTicketMessages.createdAt, since),
        scope.kind === "portal" ? sql`${supportTicketMessages.isInternal} = false` : undefined,
        scope.kind === "portal"
          ? sql`exists (select 1 from support_tickets stream_ticket where stream_ticket.id=${supportTicketMessages.ticketId} and stream_ticket.organization_id=${scope.organizationId})`
          : undefined,
      ),
    )
    .orderBy(asc(supportTicketMessages.createdAt), asc(supportTicketMessages.id))
    .limit(MAX_HISTORY_PAGE_SIZE);
  return rows.map(({ __cursorAt, ...message }) => ({
    message,
    position: { at: __cursorAt, id: message.id },
  }));
}
