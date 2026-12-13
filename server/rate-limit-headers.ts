export type RateLimitSnapshot = { limit: number; remaining: number; reset: number };

/** Reset retains the existing Unix-millisecond contract. Retry-After is seconds. */
export function rateLimitHeaders(
  result: RateLimitSnapshot,
  scope: "ip" | "api-key",
  denied = false,
) {
  return {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(Math.max(0, result.remaining)),
    "X-RateLimit-Reset": String(result.reset),
    "X-RateLimit-Scope": scope,
    ...(denied
      ? { "Retry-After": String(Math.max(1, Math.ceil((result.reset - Date.now()) / 1000))) }
      : {}),
  };
}
