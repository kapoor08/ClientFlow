"use server";
import { withWorkspaceAction } from "@/server/auth/workspace-scope";
import { DomainError } from "@/server/domain-errors";

import { revalidatePath } from "next/cache";
import { getServerSession } from "@/server/auth/session";
import { getClientModuleAccessForUser } from "@/server/clients";
import { assertModuleAction } from "@/server/auth/module-action";
import { createClientNote, updateClientNote, deleteClientNote } from "@/server/client-notes";

async function getAccess(clientId: string) {
  const session = await getServerSession({ feature: "clients" });
  if (!session) throw DomainError.unauthorized("Unauthorized");
  const access = await getClientModuleAccessForUser(session.user.id);
  if (!access) throw DomainError.forbidden("Forbidden");
  assertModuleAction(access, "clients", "edit");
  return { userId: session.user.id, organizationId: access.organizationId, clientId };
}

export async function addClientNoteAction(
  clientId: string,
  type: string,
  content: string,
  workspaceOrganizationId?: string,
) {
  return withWorkspaceAction(workspaceOrganizationId, async () => {
    const { userId, organizationId } = await getAccess(clientId);
    const trimmed = content.trim();
    if (!trimmed) throw DomainError.validation("Note content is required.");
    await createClientNote({
      clientId,
      organizationId,
      type,
      content: trimmed,
      createdByUserId: userId,
    });
    revalidatePath(`/clients/${clientId}`);
  });
}

export async function editClientNoteAction(
  noteId: string,
  clientId: string,
  type: string,
  content: string,
  workspaceOrganizationId?: string,
) {
  return withWorkspaceAction(workspaceOrganizationId, async () => {
    const { userId, organizationId } = await getAccess(clientId);
    const trimmed = content.trim();
    if (!trimmed) throw DomainError.validation("Note content is required.");
    await updateClientNote({ noteId, organizationId, type, content: trimmed, actorUserId: userId });
    revalidatePath(`/clients/${clientId}`);
  });
}

export async function removeClientNoteAction(
  noteId: string,
  clientId: string,
  workspaceOrganizationId?: string,
) {
  return withWorkspaceAction(workspaceOrganizationId, async () => {
    const { userId, organizationId } = await getAccess(clientId);
    await deleteClientNote({ noteId, organizationId, actorUserId: userId });
    revalidatePath(`/clients/${clientId}`);
  });
}
