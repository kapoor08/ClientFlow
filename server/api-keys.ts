import { dbForTenant } from "@/server/db/tenant-db";
import { reportDiagnostic } from "@/server/observability/diagnostics";
import { DomainError } from "@/server/domain-errors";
import "server-only";

import { createHash, randomBytes } from "crypto";
import { and, desc, eq } from "drizzle-orm";
import { apiKeys } from "@/db/schema";

import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { writeAuditLog } from "@/server/security/audit";
import { getApiKeyMonthlyUsage } from "@/server/rate-limit";

export type ApiKeyItem = {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  isActive: boolean;
  /** Calls made by this key in the current calendar month (Redis-backed, best-effort). */
  monthlyUsage: number;
};

function hashKey(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function generateKey(): { raw: string; prefix: string; hash: string } {
  const raw = `cf_${randomBytes(32).toString("hex")}`;
  const prefix = raw.slice(0, 12);
  const hash = hashKey(raw);
  return { raw, prefix, hash };
}

export async function listApiKeysForUser(userId: string): Promise<ApiKeyItem[] | null> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) return null;

  const tenantDb = dbForTenant(ctx.organizationId);
  const rows = await tenantDb
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      keyPrefix: apiKeys.keyPrefix,
      createdAt: apiKeys.createdAt,
      lastUsedAt: apiKeys.lastUsedAt,
      expiresAt: apiKeys.expiresAt,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.organizationId, ctx.organizationId))
    .orderBy(desc(apiKeys.createdAt));

  // Fetch monthly usage in parallel - one Redis GET per key. Cheap; the API
  // key list typically has under a dozen rows per org.
  const usages = await Promise.all(rows.map((r) => getApiKeyMonthlyUsage(r.id)));

  return rows.map((r, i) => ({
    ...r,
    isActive: !r.revokedAt && (!r.expiresAt || r.expiresAt > new Date()),
    monthlyUsage: usages[i],
  }));
}

export async function createApiKeyForUser(
  userId: string,
  name: string,
  expiresInDays?: number,
): Promise<{ id: string; key: string; prefix: string }> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) throw DomainError.forbidden("No active organization found.");
  if (!ctx.canManageSettings) throw DomainError.forbidden("Only admins can create API keys.");

  const trimmed = name.trim();
  if (!trimmed) throw DomainError.validation("Key name is required.");

  const { raw, prefix, hash } = generateKey();
  const id = crypto.randomUUID();
  const expiresAt = expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000) : null;

  const tenantDb = dbForTenant(ctx.organizationId);
  await tenantDb.insert(apiKeys).values({
    id,
    organizationId: ctx.organizationId,
    name: trimmed,
    keyHash: hash,
    keyPrefix: prefix,
    createdByUserId: userId,
    expiresAt,
  });

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "api_key.created",
    entityType: "api_key",
    entityId: id,
    metadata: { name: trimmed, keyPrefix: prefix, expiresAt: expiresAt?.toISOString() ?? null },
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.api.keys", error));

  return { id, key: raw, prefix };
}

export async function revokeApiKeyForUser(userId: string, keyId: string): Promise<void> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) throw DomainError.forbidden("No active organization found.");
  if (!ctx.canManageSettings) throw DomainError.forbidden("Only admins can revoke API keys.");

  const tenantDb = dbForTenant(ctx.organizationId);
  const [existing] = await tenantDb
    .select({ id: apiKeys.id, name: apiKeys.name, keyPrefix: apiKeys.keyPrefix })
    .from(apiKeys)
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.organizationId, ctx.organizationId)))
    .limit(1);

  if (!existing) throw DomainError.notFound("API key not found.");

  await tenantDb
    .update(apiKeys)
    .set({ revokedAt: new Date(), updatedAt: new Date() })
    .where(eq(apiKeys.id, keyId));

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "api_key.revoked",
    entityType: "api_key",
    entityId: keyId,
    metadata: { name: existing.name, keyPrefix: existing.keyPrefix },
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.api.keys", error));
}

export async function deleteApiKeyForUser(userId: string, keyId: string): Promise<void> {
  const ctx = await getOrganizationSettingsContextForUser(userId);
  if (!ctx) throw DomainError.forbidden("No active organization found.");
  if (!ctx.canManageSettings) throw DomainError.forbidden("Only admins can delete API keys.");

  const tenantDb = dbForTenant(ctx.organizationId);
  const [existing] = await tenantDb
    .select({ id: apiKeys.id, name: apiKeys.name, keyPrefix: apiKeys.keyPrefix })
    .from(apiKeys)
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.organizationId, ctx.organizationId)))
    .limit(1);

  if (!existing) throw DomainError.notFound("API key not found.");

  await tenantDb.delete(apiKeys).where(eq(apiKeys.id, keyId));

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "api_key.deleted",
    entityType: "api_key",
    entityId: keyId,
    metadata: { name: existing.name, keyPrefix: existing.keyPrefix },
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.api.keys", error));
}
