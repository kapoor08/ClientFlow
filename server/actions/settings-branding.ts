"use server";
import { withWorkspaceAction } from "@/server/auth/workspace-scope";
import { DomainError } from "@/server/domain-errors";

import { revalidatePath } from "next/cache";
import { getServerSession } from "@/server/auth/session";
import { updateOrganizationBrandingForUser } from "@/server/organization-settings";

export async function saveBrandingAction(
  input: {
    logoUrl: string | null;
    brandColor: string | null;
  },
  workspaceOrganizationId?: string,
): Promise<{ logoUrl: string | null; brandColor: string | null }> {
  return withWorkspaceAction(workspaceOrganizationId, async () => {
    const session = await getServerSession({ feature: "settings" });
    if (!session?.user) throw DomainError.unauthorized("Unauthorized.");

    const saved = await updateOrganizationBrandingForUser(session.user.id, {
      logoUrl: input.logoUrl,
      brandColor: input.brandColor,
    });

    revalidatePath("/", "layout");

    return saved;
  });
}
