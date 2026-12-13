import "server-only";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { WebhookAccessError } from "./errors";

export async function getWebhookAdminContext(userId: string) {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (
    !context ||
    context.canManageSettings !== true ||
    !["owner", "admin"].includes(context.roleKey ?? "")
  )
    throw new WebhookAccessError();
  return context;
}
