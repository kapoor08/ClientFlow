"use server";
import { withWorkspaceAction } from "@/server/auth/workspace-scope";
import { DomainError } from "@/server/domain-errors";

import { revalidatePath } from "next/cache";
import { getServerSession } from "@/server/auth/session";
import { updateOrganizationSettingsForUser } from "@/server/organization-settings";

export type SettingsActionState = {
  status: "idle" | "success" | "error";
  message: string;
};

export async function updateOrganizationSettingsAction(
  _previousState: SettingsActionState,
  formData: FormData,
): Promise<SettingsActionState> {
  try {
    return await withWorkspaceAction(String(formData.get("_workspace") ?? ""), async () => {
      const session = await getServerSession({ feature: "settings" });

      if (!session?.user) {
        return {
          status: "error",
          message: "You must be signed in to update organization settings.",
        };
      }

      try {
        await updateOrganizationSettingsForUser(session.user.id, {
          name: String(formData.get("name") ?? ""),
          slug: String(formData.get("slug") ?? ""),
          timezone: String(formData.get("timezone") ?? ""),
          currencyCode: String(formData.get("currencyCode") ?? ""),
          requireEmailVerification:
            String(formData.get("requireEmailVerification") ?? "false") === "true",
        });

        revalidatePath("/settings");

        return {
          status: "success",
          message: "Organization settings updated.",
        };
      } catch (error) {
        return {
          status: "error",
          message:
            error instanceof Error ? error.message : "Unable to update organization settings.",
        };
      }
    });
  } catch (error) {
    if (error instanceof DomainError) return { status: "error", message: error.message };
    throw error;
  }
}
