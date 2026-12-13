import "server-only";
import { eq } from "drizzle-orm";
import { organizations } from "@/db/schema";
import { db } from "@/server/db/client";
import { assertIpAllowedForOrg } from "@/server/security/ip-allowlist";
import { getSubscriptionAccessForOrganization } from "@/server/subscription/access";
import { OrganizationApiAccessError } from "./api-access-errors";

/** Credential-independent policy: organizationId must come from verified server-side identity. */
export async function assertOrganizationApiAccess(
  organizationId: string,
  requestHeaders: Headers,
): Promise<void> {
  const [org] = await db
    .select({
      isActive: organizations.isActive,
      status: organizations.status,
      deletedAt: organizations.deletedAt,
    })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  if (!org || org.isActive !== true || org.status !== "active" || org.deletedAt !== null)
    throw new OrganizationApiAccessError("organization");
  await assertIpAllowedForOrg(organizationId, requestHeaders);
  const subscription = await getSubscriptionAccessForOrganization(organizationId);
  if (!subscription?.hasAccess) throw new OrganizationApiAccessError("subscription");
}
