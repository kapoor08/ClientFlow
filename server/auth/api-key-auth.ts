import "server-only";

import { hashApiKey } from "@/lib/auth/api-key-hash";
export { hashApiKey };
import { and, eq, isNull, or, gt } from "drizzle-orm";
import { db } from "@/server/db/client";
import { apiKeys } from "@/db/schema";

export type ApiKeyAuthResult = {
  organizationId: string;
  keyId: string;
};

/**
 * Validates an API key from an `X-API-Key` header value.
 * Returns the associated organizationId and keyId on success,
 * or null if the key is invalid, revoked, or expired.
 *
 * Credential validation only; accepted-request accounting happens after access policy checks.
 */
export async function validateApiKey(raw: string): Promise<ApiKeyAuthResult | null> {
  if (!raw || raw.length > 1024) return null;
  const hash = hashApiKey(raw);
  const now = new Date();

  const [row] = await db
    .select({
      id: apiKeys.id,
      organizationId: apiKeys.organizationId,
      expiresAt: apiKeys.expiresAt,
    })
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, hash), isNull(apiKeys.revokedAt)))
    .limit(1);

  if (!row) return null;
  if (row.expiresAt && (!Number.isFinite(row.expiresAt.getTime()) || row.expiresAt <= now))
    return null;

  return { organizationId: row.organizationId, keyId: row.id };
}

export async function markApiKeyUsed(identity: ApiKeyAuthResult): Promise<void> {
  const now = new Date();
  await db
    .update(apiKeys)
    .set({ lastUsedAt: now, updatedAt: now })
    .where(
      and(
        eq(apiKeys.id, identity.keyId),
        eq(apiKeys.organizationId, identity.organizationId),
        isNull(apiKeys.revokedAt),
        or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, now)),
      ),
    );
}
