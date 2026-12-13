import "server-only";
import { domainActorContext } from "@/server/outbox/commit";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { dbForTenant } from "@/server/db/tenant-db";
import { apiIdempotencyKeys as keys } from "@/db/schema";
import { ApiError } from "@/server/api/helpers";
import { utcWallTimestamp } from "@/db/utc-timestamps";
import { isIdempotencyFingerprint, type IdempotencyFingerprint } from "./idempotency-fingerprint";

export type IdempotencyClaim = {
  id: string;
  organizationId: string;
  key: string;
  requestHash: string;
};
export type IdempotencyResponse = { status: number; body: unknown };
export type IdempotencyResolution =
  | { kind: "cached"; status: number; body: unknown }
  | { kind: "claimed"; claim: IdempotencyClaim };
export const idempotencyUnavailable = () =>
  new ApiError(
    "Unable to confirm this request's outcome. Retry with the same Idempotency-Key.",
    503,
    "IDEMPOTENCY_UNAVAILABLE",
    5,
  );
const inProgress = () =>
  new ApiError(
    "This Idempotency-Key is being processed. Retry with the same key shortly.",
    409,
    "IDEMPOTENCY_IN_PROGRESS",
    3,
  );

/** Atomic five-minute lease. The row ID is an opaque generation/ownership token. */
export async function claimIdempotencyKey(
  organizationId: string,
  key: string,
  requestHash: IdempotencyFingerprint,
): Promise<IdempotencyResolution> {
  if (!isIdempotencyFingerprint(requestHash))
    throw new ApiError(
      "A versioned operation fingerprint is required.",
      400,
      "INVALID_IDEMPOTENCY_REQUEST",
    );
  const id = crypto.randomUUID();
  const db = dbForTenant(organizationId);
  try {
    const [claimed] = await db
      .insert(keys)
      .values({
        id,
        organizationId,
        key,
        requestHash,
        responseCode: null,
        responseBody: null,
        expiresAt: sql`${utcWallTimestamp} + interval '5 minutes'`,
        createdAt: utcWallTimestamp,
      })
      .onConflictDoUpdate({
        target: [keys.organizationId, keys.key],
        set: {
          id,
          requestHash,
          responseCode: null,
          responseBody: null,
          expiresAt: sql`${utcWallTimestamp} + interval '5 minutes'`,
          createdAt: utcWallTimestamp,
        },
        setWhere: sql`${keys.expiresAt} <= ${utcWallTimestamp}`,
      })
      .returning({ id: keys.id });
    if (claimed) return { kind: "claimed", claim: { id, organizationId, key, requestHash } };
    const [existing] = await db
      .select({
        requestHash: keys.requestHash,
        status: keys.responseCode,
        body: keys.responseBody,
        expiresAt: keys.expiresAt,
        expired: sql<boolean>`${keys.expiresAt} <= ${utcWallTimestamp}`,
      })
      .from(keys)
      .where(and(eq(keys.organizationId, organizationId), eq(keys.key, key)))
      .limit(1);
    if (!existing || existing.expired) throw idempotencyUnavailable();
    if (!isIdempotencyFingerprint(existing.requestHash))
      throw new ApiError(
        "This key has an unverifiable legacy operation. Reconcile the original result before submitting another request.",
        409,
        "IDEMPOTENCY_LEGACY_CONFLICT",
      );
    if (!existing.expiresAt || existing.requestHash !== requestHash)
      throw new ApiError(
        "Idempotency-Key conflicts with an existing request. Use a new key for a new request.",
        409,
        "IDEMPOTENCY_CONFLICT",
      );
    if (existing.status === null) throw inProgress();
    return { kind: "cached", status: existing.status, body: existing.body };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw idempotencyUnavailable();
  }
}
const ownership = (claim: IdempotencyClaim) =>
  and(
    eq(keys.id, claim.id),
    eq(keys.organizationId, claim.organizationId),
    eq(keys.key, claim.key),
    eq(keys.requestHash, claim.requestHash),
    isNull(keys.responseCode),
  );

/** Lock and fence the lease, mutate, and store the response in one HTTP transaction.
 * Division by zero deliberately aborts the transaction if no owned live row remains.
 * The row lock prevents a waiting takeover from racing the committed response.
 */
export async function commitIdempotentMutation(
  claim: IdempotencyClaim,
  mutation: BatchItem<"pg">,
  response: IdempotencyResponse,
): Promise<void> {
  const db = dbForTenant(claim.organizationId);
  await db.batch([
    db.execute(sql`with owned as (select ${keys.id} from ${keys} where ${ownership(claim)} and ${keys.expiresAt} > ${utcWallTimestamp} for update)
      select 1 / count(*)::integer as ownership from owned`),
    domainActorContext(null),
    mutation,
    db
      .update(keys)
      .set({
        responseCode: response.status,
        responseBody: response.body,
        expiresAt: sql`${utcWallTimestamp} + interval '24 hours'`,
      })
      .where(ownership(claim)),
  ]);
}

/** Use only before submission or after an explicit database quota exception
 * proves the entire submitted batch rolled back. Never on transport ambiguity.
 */
export async function releaseIdempotencyClaim(claim: IdempotencyClaim): Promise<void> {
  const db = dbForTenant(claim.organizationId);
  await db.delete(keys).where(ownership(claim));
}
