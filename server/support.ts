import { dbForTenant } from "@/server/db/tenant-db";
import { historyWindow } from "@/server/db/history-pagination";
import type {
  HistoryOptions,
  HistoryPage,
  HistoryPageInfo,
  TicketStreamPosition,
} from "@/schemas/history-pagination";
import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { supportTicketEvents, supportTicketMessages, supportTickets } from "@/db/schema";
import { user } from "@/db/auth-schema";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { guardAdmin } from "@/server/auth/admin-guard";
import { addMessageSchema } from "@/schemas/support";
import { adminReplySchema } from "@/schemas/admin/support";

export class SupportReplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupportReplyError";
  }
}

// ── SLA defaults (minutes) ────────────────────────────────────────────────────

const DEFAULT_SLA: Record<string, { firstResponseMinutes: number; resolutionMinutes: number }> = {
  urgent: { firstResponseMinutes: 60, resolutionMinutes: 240 },
  high: { firstResponseMinutes: 240, resolutionMinutes: 1440 },
  normal: { firstResponseMinutes: 480, resolutionMinutes: 2880 },
  low: { firstResponseMinutes: 1440, resolutionMinutes: 4320 },
};

// ── Types ─────────────────────────────────────────────────────────────────────

export type PortalTicketRow = {
  id: string;
  subject: string;
  status: string;
  priority: string;
  category: string;
  messageCount: number;
  firstResponseDueAt: Date | null;
  firstRespondedAt: Date | null;
  lastActivityAt: Date;
  createdAt: Date;
};

export type PortalTicketMessage = {
  id: string;
  authorName: string | null;
  authorRole: string;
  body: string;
  createdAt: Date;
};

export type PortalTicketDetail = {
  id: string;
  subject: string;
  description: string;
  status: string;
  priority: string;
  category: string;
  firstResponseDueAt: Date | null;
  firstRespondedAt: Date | null;
  resolutionDueAt: Date | null;
  resolvedAt: Date | null;
  lastActivityAt: Date;
  createdAt: Date;
  messages: PortalTicketMessage[];
  messagePageInfo?: HistoryPageInfo;
  streamPosition?: TicketStreamPosition;
};

// ── Read operations ───────────────────────────────────────────────────────────

export async function listSupportTickets(orgId: string): Promise<PortalTicketRow[]> {
  return (await listSupportTicketsPage(orgId)).items;
}
export async function listSupportTicketsPage(
  orgId: string,
  options: HistoryOptions = {},
): Promise<HistoryPage<PortalTicketRow>> {
  const window = historyWindow(
    ["portal-tickets", orgId],
    { at: supportTickets.createdAt, id: supportTickets.id, createdAt: supportTickets.createdAt },
    options,
  );
  const tenantDb = dbForTenant(orgId);
  const rows = await tenantDb
    .select({
      id: supportTickets.id,
      subject: supportTickets.subject,
      status: supportTickets.status,
      priority: supportTickets.priority,
      category: supportTickets.category,
      messageCount: sql<number>`(
        SELECT count(*)::int FROM support_ticket_messages
        WHERE ticket_id = ${supportTickets.id}
      )`,
      firstResponseDueAt: supportTickets.firstResponseDueAt,
      firstRespondedAt: supportTickets.firstRespondedAt,
      lastActivityAt: supportTickets.lastActivityAt,
      createdAt: supportTickets.createdAt,
      ...window.fields,
    })
    .from(supportTickets)
    .where(and(eq(supportTickets.organizationId, orgId), window.where))
    .orderBy(...window.orderBy)
    .limit(window.limit);

  return window.page(rows);
}

export async function getSupportTicket(
  ticketId: string,
  orgId: string,
  options: HistoryOptions = {},
): Promise<PortalTicketDetail | null> {
  const tenantDb = dbForTenant(orgId);
  const [ticket] = await tenantDb
    .select({
      id: supportTickets.id,
      subject: supportTickets.subject,
      description: supportTickets.description,
      status: supportTickets.status,
      priority: supportTickets.priority,
      category: supportTickets.category,
      firstResponseDueAt: supportTickets.firstResponseDueAt,
      firstRespondedAt: supportTickets.firstRespondedAt,
      resolutionDueAt: supportTickets.resolutionDueAt,
      resolvedAt: supportTickets.resolvedAt,
      lastActivityAt: supportTickets.lastActivityAt,
      createdAt: supportTickets.createdAt,
    })
    .from(supportTickets)
    .where(and(eq(supportTickets.id, ticketId), eq(supportTickets.organizationId, orgId)));

  if (!ticket) return null;
  const window = historyWindow(
    ["support-messages", "portal", orgId, ticketId],
    {
      at: supportTicketMessages.createdAt,
      id: supportTicketMessages.id,
      createdAt: supportTicketMessages.createdAt,
    },
    options,
  );

  const messages = await tenantDb
    .select({
      id: supportTicketMessages.id,
      authorName: user.name,
      authorRole: supportTicketMessages.authorRole,
      body: supportTicketMessages.body,
      createdAt: supportTicketMessages.createdAt,
      ...window.fields,
    })
    .from(supportTicketMessages)
    .leftJoin(user, eq(user.id, supportTicketMessages.authorUserId))
    .where(
      and(
        eq(supportTicketMessages.ticketId, ticketId),
        eq(supportTicketMessages.isInternal, false),
        sql`exists (select 1 from support_tickets history_ticket where history_ticket.id=${supportTicketMessages.ticketId} and history_ticket.organization_id=${orgId})`,
        window.where,
      ),
    )
    .orderBy(...window.orderBy)
    .limit(window.limit);

  const page = window.page(messages);
  return {
    ...ticket,
    messages: page.items.reverse(),
    messagePageInfo: page.pageInfo,
    streamPosition: messages[0] ? { at: messages[0].__cursorAt, id: messages[0].id } : undefined,
  };
}

// ── Write operations ──────────────────────────────────────────────────────────

type CreateTicketInput = {
  subject: string;
  description: string;
  category: string;
  priority: string;
};

async function logTicketEvent(opts: {
  organizationId: string;
  ticketId: string;
  actorUserId: string | null;
  eventType: string;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
}) {
  await dbForTenant(opts.organizationId)
    .insert(supportTicketEvents)
    .values({
      id: sql`gen_random_uuid()`,
      ticketId: opts.ticketId,
      actorUserId: opts.actorUserId,
      eventType: opts.eventType,
      oldValues: opts.oldValues ?? null,
      newValues: opts.newValues ?? null,
    });
}

export async function createSupportTicket(
  userId: string,
  orgId: string,
  input: CreateTicketInput,
): Promise<string> {
  const sla = DEFAULT_SLA[input.priority] ?? DEFAULT_SLA.normal;
  const now = new Date();
  const firstResponseDueAt = new Date(now.getTime() + sla.firstResponseMinutes * 60_000);
  const resolutionDueAt = new Date(now.getTime() + sla.resolutionMinutes * 60_000);

  const tenantDb = dbForTenant(orgId);
  const [row] = await tenantDb
    .insert(supportTickets)
    .values({
      id: sql`gen_random_uuid()`,
      organizationId: orgId,
      createdByUserId: userId,
      subject: input.subject,
      description: input.description,
      category: input.category,
      priority: input.priority,
      status: "open",
      firstResponseDueAt,
      resolutionDueAt,
      lastActivityAt: now,
    })
    .returning({ id: supportTickets.id });

  await logTicketEvent({
    organizationId: orgId,
    ticketId: row.id,
    actorUserId: userId,
    eventType: "ticket.created",
    newValues: {
      subject: input.subject,
      priority: input.priority,
      category: input.category,
    },
  });

  return row.id;
}

type AuthorizedReplyActor =
  | { kind: "portal"; userId: string; organizationId: string }
  | { kind: "platform-admin"; userId: string };

// Private: callers cannot choose their own author role, internal-note authority or tenant.
async function appendAuthorizedReply(
  actor: AuthorizedReplyActor,
  input: { ticketId: string; body: string },
  isInternal = false,
): Promise<void> {
  const isAdmin = actor.kind === "platform-admin";
  const scopedDb = actor.kind === "portal" ? dbForTenant(actor.organizationId) : db;
  const authorRole = isAdmin ? "admin" : "user";
  const now = new Date().toISOString();
  const scope = and(
    eq(supportTickets.id, input.ticketId),
    actor.kind === "portal" ? eq(supportTickets.organizationId, actor.organizationId) : undefined,
  );

  // One PostgreSQL statement: every insert depends on the scoped UPDATE's returned row.
  // A missing/foreign ticket writes nothing; an insert/event failure rolls back the update too.
  const result = await scopedDb.execute<{ id: string }>(sql`
    WITH authorized_ticket AS (
      UPDATE ${supportTickets}
      SET last_activity_at = ${now}::timestamp,
          updated_at = ${now}::timestamp,
          first_responded_at = ${
            isAdmin
              ? sql`COALESCE(${supportTickets.firstRespondedAt}, ${now}::timestamp)`
              : supportTickets.firstRespondedAt
          }
      WHERE ${scope}
      RETURNING id
    ), inserted_message AS (
      INSERT INTO ${supportTicketMessages}
        (id, ticket_id, author_user_id, author_role, body, is_internal)
      SELECT gen_random_uuid()::text, id, ${actor.userId}, ${authorRole}, ${input.body}, ${isInternal}
      FROM authorized_ticket
      RETURNING ticket_id
    )
    INSERT INTO ${supportTicketEvents} (id, ticket_id, actor_user_id, event_type)
    SELECT gen_random_uuid()::text, ticket_id, ${actor.userId},
      ${isInternal ? "message.internal" : `message.${authorRole}`}
    FROM inserted_message
    RETURNING id
  `);
  if (result.rows.length === 0) throw new SupportReplyError("Ticket is unavailable.");
}

/** Portal support is an organization-wide shared inbox, matching list/detail scope. */
export async function replyToSupportTicketForUser(userId: string, values: unknown): Promise<void> {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context || context.roleKey !== "client") throw new SupportReplyError("Unauthorized");
  const parsed = addMessageSchema.safeParse(values);
  if (!parsed.success) throw new SupportReplyError("Invalid reply.");
  await appendAuthorizedReply(
    { kind: "portal", userId, organizationId: context.organizationId },
    parsed.data,
  );
}

/** Platform staff may reply across organizations; workspace admin roles do not grant this. */
export async function replyToSupportTicketAsAdmin(values: unknown): Promise<void> {
  const admin = await guardAdmin();
  if (!admin) throw new SupportReplyError("Forbidden");
  const parsed = adminReplySchema.safeParse(values);
  if (!parsed.success) throw new SupportReplyError("Invalid reply.");
  await appendAuthorizedReply(
    { kind: "platform-admin", userId: admin.user.id },
    parsed.data,
    parsed.data.isInternal,
  );
}

export async function updateTicketStatus(
  ticketId: string,
  status: string,
  actorUserId: string,
): Promise<void> {
  const [previous] = await db
    .select({ status: supportTickets.status, organizationId: supportTickets.organizationId })
    .from(supportTickets)
    .where(eq(supportTickets.id, ticketId))
    .limit(1);
  if (!previous) throw new SupportReplyError("Ticket is unavailable.");

  const now = new Date();
  await db
    .update(supportTickets)
    .set({
      status,
      resolvedAt: status === "resolved" ? now : supportTickets.resolvedAt,
      closedAt: status === "closed" ? now : supportTickets.closedAt,
      lastActivityAt: now,
      updatedAt: now,
    })
    .where(eq(supportTickets.id, ticketId));

  await logTicketEvent({
    ticketId,
    organizationId: previous.organizationId,
    actorUserId,
    eventType: "status.changed",
    oldValues: previous ? { status: previous.status } : undefined,
    newValues: { status },
  });
}

export async function assignTicket(
  ticketId: string,
  adminUserId: string | null,
  actorUserId: string,
): Promise<void> {
  const [previous] = await db
    .select({
      assigned: supportTickets.assignedPlatformAdminUserId,
      organizationId: supportTickets.organizationId,
    })
    .from(supportTickets)
    .where(eq(supportTickets.id, ticketId))
    .limit(1);
  if (!previous) throw new SupportReplyError("Ticket is unavailable.");

  await db
    .update(supportTickets)
    .set({
      assignedPlatformAdminUserId: adminUserId,
      lastActivityAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(supportTickets.id, ticketId));

  await logTicketEvent({
    ticketId,
    organizationId: previous.organizationId,
    actorUserId,
    eventType: adminUserId ? "ticket.assigned" : "ticket.unassigned",
    oldValues: previous ? { assignedPlatformAdminUserId: previous.assigned } : undefined,
    newValues: { assignedPlatformAdminUserId: adminUserId },
  });
}

export async function countSupportTickets(orgId: string): Promise<number> {
  const tenantDb = dbForTenant(orgId);
  const [row] = await tenantDb
    .select({ total: sql<number>`count(*)` })
    .from(supportTickets)
    .where(eq(supportTickets.organizationId, orgId));
  return Number(row?.total ?? 0);
}
