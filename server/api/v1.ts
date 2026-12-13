import "server-only";

import { authenticateApiKeyRequest } from "@/server/auth/api-key-request";
import { parseOffsetPagination } from "@/schemas/pagination";

export type V1AuthContext = {
  organizationId: string;
  keyId: string;
};

/**
 * Strict API-key-only auth for the public `/api/v1/*` surface. Unlike the
 * internal `requireSessionOrApiKeyAuth` helper, this does NOT fall back to
 * the session cookie - third-party integrations should never accidentally
 * inherit a browser session.
 *
 * Also enforces the per-API-key rate limit (1,000 req/min). The IP-based
 * safety ceiling at middleware is 10,000/minute per source IP; authenticated
 * keys each retain a separate 1,000/minute quota within that aggregate ceiling.
 *
 * Fire-and-forgets a monthly usage counter so the API-key UI can show
 * customers their current usage without an extra request log table.
 */
export async function requireV1Auth(request: Request): Promise<V1AuthContext> {
  return authenticateApiKeyRequest(request);
}

/**
 * Parse bounded decimal integers; invalid input is a typed validation failure.
 */
export function parseV1Pagination(searchParams: URLSearchParams): {
  limit: number;
  offset: number;
} {
  return parseOffsetPagination(searchParams);
}
