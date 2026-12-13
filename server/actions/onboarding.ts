"use server";
import { withWorkspaceAction } from "@/server/auth/workspace-scope";
import { DomainError } from "@/server/domain-errors";

import { redirect } from "next/navigation";
import { getServerSession } from "@/server/auth/session";
import {
  updateOrganizationSettingsForUser,
  completeOnboardingForUser,
} from "@/server/organization-settings";
import { organizationProfileSchema } from "@/schemas/onboarding";

export type OnboardingActionState = {
  status: "idle" | "success" | "error";
  message: string;
};

export async function saveOrganizationProfileAction(
  _prev: OnboardingActionState,
  formData: FormData,
): Promise<OnboardingActionState> {
  try {
    return await withWorkspaceAction(String(formData.get("_workspace") ?? ""), async () => {
      const session = await getServerSession({ action: "onboarding" });
      if (!session?.user) {
        return { status: "error", message: "Not authenticated." };
      }

      const parsed = organizationProfileSchema.safeParse({
        name: String(formData.get("name") ?? "").trim(),
        slug: String(formData.get("slug") ?? "").trim(),
        timezone: String(formData.get("timezone") ?? "UTC"),
        currencyCode: String(formData.get("currencyCode") ?? "USD"),
      });

      if (!parsed.success) {
        const first = parsed.error.issues[0];
        return {
          status: "error",
          message: first?.message ?? "Please review the form and try again.",
        };
      }

      try {
        await updateOrganizationSettingsForUser(session.user.id, {
          ...parsed.data,
          requireEmailVerification: false,
        });
      } catch (err) {
        return {
          status: "error",
          message: err instanceof Error ? err.message : "Failed to save.",
        };
      }

      redirect("/onboarding/workspace");
    });
  } catch (error) {
    if (error instanceof DomainError) return { status: "error", message: error.message };
    throw error;
  }
}

export async function skipToCompleteAction(): Promise<never> {
  redirect("/onboarding/complete");
}

export async function finishOnboardingAction(formData?: FormData): Promise<never> {
  return withWorkspaceAction(String(formData?.get("_workspace") ?? ""), async () => {
    const session = await getServerSession({ action: "onboarding" });
    if (session?.user) {
      await completeOnboardingForUser(session.user.id);
    }
    redirect("/dashboard");
  });
}
