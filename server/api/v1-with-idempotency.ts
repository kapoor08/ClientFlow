import "server-only";
import { NextResponse } from "next/server";
import type { BatchItem } from "drizzle-orm/batch";
import {
  claimIdempotencyKey,
  commitIdempotentMutation,
  releaseIdempotencyClaim,
  idempotencyUnavailable,
  type IdempotencyResponse,
} from "@/server/api/idempotency";
import { ApiError } from "@/server/api/helpers";
import { databaseQuotaError } from "@/server/subscription/quota-error";
import { createIdempotencyFingerprint, type IdempotencyOperation } from "./idempotency-fingerprint";

export type IdempotencyExecution = {
  commit(mutation: BatchItem<"pg">, response: IdempotencyResponse): Promise<void>;
};
const json = (response: IdempotencyResponse, replayed = false) =>
  NextResponse.json(response.body, {
    status: response.status,
    headers: {
      "Cache-Control": "private, no-store",
      ...(replayed ? { "idempotency-replayed": "true" } : {}),
    },
  });

/** A keyed handler must submit its unexecuted business write through execution.commit. */
export async function withIdempotency<T>(
  request: Request,
  organizationId: string,
  rawBody: string,
  handler: (execution?: IdempotencyExecution) => Promise<{ status: number; body: T }>,
  operation: IdempotencyOperation,
): Promise<NextResponse> {
  const key = request.headers.get("idempotency-key");
  if (key === null) return json(await handler());
  if (!key.trim() || key.length > 200)
    throw new ApiError("Idempotency-Key must contain 1 to 200 characters.", 400);
  if (request.method !== operation?.method)
    throw new ApiError(
      "Request method does not match the idempotency operation.",
      400,
      "INVALID_IDEMPOTENCY_REQUEST",
    );
  const fingerprint = createIdempotencyFingerprint(operation, rawBody);
  const resolution = await claimIdempotencyKey(organizationId, key, fingerprint);
  if (resolution.kind === "cached") return json(resolution, true);
  let submitted = false;
  let committed: IdempotencyResponse | undefined;
  try {
    await handler({
      commit: async (mutation, response) => {
        if (submitted) throw idempotencyUnavailable();
        // Validate and canonicalize JSON before any write, so committed replay is exact.
        const prepared = json(response);
        const canonical = {
          status: response.status,
          body: JSON.parse(await prepared.text()) as unknown,
        };
        submitted = true;
        await commitIdempotentMutation(resolution.claim, mutation, canonical);
        committed = canonical;
      },
    });
    if (!committed) throw idempotencyUnavailable();
    return json(committed);
  } catch (error) {
    if (committed) return json(committed);
    const quota = submitted ? databaseQuotaError(error) : undefined;
    if (quota) {
      // The explicit PostgreSQL exception proves the whole submitted batch
      // rolled back, including mutation, usage and cached response.
      try {
        await releaseIdempotencyClaim(resolution.claim);
      } catch {
        throw idempotencyUnavailable();
      }
      throw quota;
    }
    if (!submitted) {
      try {
        await releaseIdempotencyClaim(resolution.claim);
      } catch {
        throw idempotencyUnavailable();
      }
      throw error;
    }
    // A failed/ambiguous HTTP acknowledgement never releases the lease. The next
    // request either replays the atomic commit or safely reclaims after expiry.
    throw idempotencyUnavailable();
  }
}
