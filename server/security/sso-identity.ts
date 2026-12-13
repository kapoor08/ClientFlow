import "server-only";

import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { account, user } from "@/db/auth-schema";
import { organizationMemberships, organizations } from "@/db/schema";
import { db } from "@/server/db/client";

const identitySchema = z.object({
  sub: z.string().min(1).max(255),
  email: z
    .string()
    .email()
    .transform((email) => email.toLowerCase()),
  email_verified: z.literal(true),
});
export type SsoIdentityScope = {
  organizationId: string;
  issuer: string;
  clientId: string;
  discoveryUrl: string;
};

export function getSsoIdentityKey(scope: SsoIdentityScope, subject: string) {
  const hash = (parts: string[]) =>
    createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  const providerId = `sso:${hash([scope.organizationId, scope.issuer, scope.clientId, scope.discoveryUrl])}`;
  return { providerId, accountId: subject, id: `sso:${hash([providerId, subject])}` };
}

/** Legacy providerId="sso" rows cannot establish trust and are never auto-migrated. */
export async function resolveSsoIdentity(scope: SsoIdentityScope, claims: unknown) {
  const identity = identitySchema.parse(claims);
  const key = getSsoIdentityKey(scope, identity.sub);
  const [linkedUser] = await db
    .select({ id: user.id, email: user.email })
    .from(account)
    .innerJoin(user, eq(user.id, account.userId))
    .innerJoin(
      organizationMemberships,
      and(
        eq(organizationMemberships.userId, user.id),
        eq(organizationMemberships.organizationId, scope.organizationId),
        eq(organizationMemberships.status, "active"),
      ),
    )
    .innerJoin(
      organizations,
      and(eq(organizations.id, scope.organizationId), eq(organizations.isActive, true)),
    )
    .where(
      and(
        eq(account.id, key.id),
        eq(account.providerId, key.providerId),
        eq(account.accountId, key.accountId),
        eq(user.isSuspended, false),
        isNull(user.deletedAt),
        eq(user.isPlatformAdmin, false),
      ),
    )
    .limit(1);
  return linkedUser ?? null;
}

/** Only called after the callback verifies the signed linking flow and its initiating session. */
export async function linkSsoIdentity(scope: SsoIdentityScope, claims: unknown, userId: string) {
  const identity = identitySchema.parse(claims);
  const [member] = await db
    .select({ id: user.id, email: user.email })
    .from(user)
    .innerJoin(
      organizationMemberships,
      and(
        eq(organizationMemberships.userId, user.id),
        eq(organizationMemberships.organizationId, scope.organizationId),
        eq(organizationMemberships.status, "active"),
      ),
    )
    .innerJoin(
      organizations,
      and(eq(organizations.id, scope.organizationId), eq(organizations.isActive, true)),
    )
    .where(
      and(
        eq(user.id, userId),
        eq(user.emailVerified, true),
        eq(user.isSuspended, false),
        isNull(user.deletedAt),
        eq(user.isPlatformAdmin, false),
      ),
    )
    .limit(1);
  if (!member || member.email.toLowerCase() !== identity.email) {
    throw new Error("SSO linking requires an active member with the same verified email.");
  }

  const key = getSsoIdentityKey(scope, identity.sub);
  // Deterministic primary key arbitrates concurrent linking. Never reassign an identity.
  await db
    .insert(account)
    .values({ ...key, userId })
    .onConflictDoNothing({ target: account.id });
  const linkedUser = await resolveSsoIdentity(scope, identity);
  if (linkedUser?.id !== userId) throw new Error("SSO identity is already linked or unavailable.");
  return key.id;
}
