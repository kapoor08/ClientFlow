import "server-only";
import { rateLimitHeaders, type RateLimitSnapshot } from "@/server/rate-limit-headers";

// Route-local metadata keyed by the actual request, never by a caller-supplied ID.
// No dependency on middleware sharing a process or trusting forwarded headers.
const snapshots = new WeakMap<Request, RateLimitSnapshot & { success: boolean }>();
export function recordApiKeyRateLimit(
  request: Request,
  result: RateLimitSnapshot & { success: boolean },
) {
  snapshots.set(request, result);
}

/** Outside idempotency storage: replay responses receive the current request's quota. */
export function withV1RateLimitHeaders<T extends Request, R extends Response>(
  handler: (request: T) => Promise<R>,
) {
  return async (request: T): Promise<R> => {
    try {
      const response = await handler(request);
      const result = snapshots.get(request);
      if (result) {
        for (const [key, value] of Object.entries(
          rateLimitHeaders(result, "api-key", !result.success),
        ))
          response.headers.set(key, value);
        response.headers.set("Cache-Control", "private, no-store");
      }
      return response;
    } finally {
      snapshots.delete(request);
    }
  };
}
