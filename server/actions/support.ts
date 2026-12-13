"use server";
import { withWorkspaceAction } from "@/server/auth/workspace-scope";

import { revalidatePath } from "next/cache";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import {
  replyToSupportTicketForUser,
  createSupportTicket,
  SupportReplyError,
} from "@/server/support";
import { addMessageSchema, createTicketSchema } from "@/schemas/support";

async function getPortalContext() {
  const session = await getServerSession({ feature: "client-portal" });
  if (!session?.user) return null;
  const ctx = await getOrganizationSettingsContextForUser(session.user.id);
  if (!ctx || ctx.roleKey !== "client") return null;
  return { userId: session.user.id, orgId: ctx.organizationId };
}

export async function createTicketAction(
  values: unknown,
  workspaceOrganizationId?: string,
): Promise<{ error?: string; id?: string }> {
  return withWorkspaceAction(workspaceOrganizationId, async () => {
    const ctx = await getPortalContext();
    if (!ctx) return { error: "Unauthorized" };

    const parsed = createTicketSchema.safeParse(values);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };

    try {
      const id = await createSupportTicket(ctx.userId, ctx.orgId, parsed.data);
      revalidatePath("/client-portal/support");
      return { id };
    } catch {
      return { error: "Failed to create ticket." };
    }
  });
}

export async function replyToTicketAction(
  values: unknown,
  workspaceOrganizationId?: string,
): Promise<{ error?: string }> {
  return withWorkspaceAction(workspaceOrganizationId, async () => {
    const ctx = await getPortalContext();
    if (!ctx) return { error: "Unauthorized" };

    const parsed = addMessageSchema.safeParse(values);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };

    const { ticketId } = parsed.data;

    try {
      await replyToSupportTicketForUser(ctx.userId, parsed.data);
      revalidatePath(`/client-portal/support/${ticketId}`);
      return {};
    } catch (error) {
      return {
        error: error instanceof SupportReplyError ? error.message : "Failed to send reply.",
      };
    }
  });
}
