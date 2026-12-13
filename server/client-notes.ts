import "server-only";
import { dbForTenant } from "@/server/db/tenant-db";
import { reportDiagnostic } from "@/server/observability/diagnostics";
import { and, desc, eq } from "drizzle-orm";
import { clientNotes } from "@/db/schema";
import { writeAuditLog } from "@/server/security/audit";
export { CLIENT_NOTE_TYPES, type ClientNoteTypeValue } from "@/schemas/client-notes";
export type ClientNoteRecord = typeof clientNotes.$inferSelect;
export type ClientNote = ClientNoteRecord;

function createId() {
  return crypto.randomUUID();
}

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getClientNotes(
  clientId: string,
  organizationId: string,
): Promise<ClientNoteRecord[]> {
  const tenantDb = dbForTenant(organizationId);
  return tenantDb
    .select()
    .from(clientNotes)
    .where(and(eq(clientNotes.clientId, clientId), eq(clientNotes.organizationId, organizationId)))
    .orderBy(desc(clientNotes.createdAt));
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function createClientNote(params: {
  clientId: string;
  organizationId: string;
  type: string;
  content: string;
  createdByUserId: string;
}): Promise<ClientNoteRecord> {
  const id = createId();
  const tenantDb = dbForTenant(params.organizationId);
  const [note] = await tenantDb
    .insert(clientNotes)
    .values({ id, ...params })
    .returning();

  writeAuditLog({
    organizationId: params.organizationId,
    actorUserId: params.createdByUserId,
    action: "client_note.created",
    entityType: "client_note",
    entityId: id,
    metadata: { clientId: params.clientId, type: params.type },
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.client.notes", error));

  return note;
}

export async function updateClientNote(params: {
  noteId: string;
  organizationId: string;
  type: string;
  content: string;
  actorUserId: string;
}): Promise<ClientNoteRecord> {
  const tenantDb = dbForTenant(params.organizationId);
  const [note] = await tenantDb
    .update(clientNotes)
    .set({ type: params.type, content: params.content })
    .where(
      and(eq(clientNotes.id, params.noteId), eq(clientNotes.organizationId, params.organizationId)),
    )
    .returning();

  writeAuditLog({
    organizationId: params.organizationId,
    actorUserId: params.actorUserId,
    action: "client_note.updated",
    entityType: "client_note",
    entityId: params.noteId,
    metadata: { type: params.type },
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.client.notes", error));

  return note;
}

export async function deleteClientNote(params: {
  noteId: string;
  organizationId: string;
  actorUserId: string;
}): Promise<void> {
  const tenantDb = dbForTenant(params.organizationId);
  await tenantDb
    .delete(clientNotes)
    .where(
      and(eq(clientNotes.id, params.noteId), eq(clientNotes.organizationId, params.organizationId)),
    );

  writeAuditLog({
    organizationId: params.organizationId,
    actorUserId: params.actorUserId,
    action: "client_note.deleted",
    entityType: "client_note",
    entityId: params.noteId,
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.client.notes", error));
}
