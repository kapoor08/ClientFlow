import "server-only";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { getSubscriptionAccessForOrganization } from "./access";

export type SubscriptionContext = {
  planCode: string;
  roleKey: string | null;
  status: string;
  trialEndsAt: Date | null;
  daysLeftInTrial: number | null;
  isTrialing: boolean;
  isActive: boolean;
  isTrialExpired: boolean;
  hasAccess: boolean;
};

export async function getSubscriptionContextForUser(
  userId: string,
): Promise<SubscriptionContext | null> {
  const orgContext = await getOrganizationSettingsContextForUser(userId);
  if (!orgContext) return null;
  const access = await getSubscriptionAccessForOrganization(orgContext.organizationId);
  return access ? { ...access, roleKey: orgContext.roleKey } : null;
}
