import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { resilientRateLimiter } from "./rate-limit-resilience";
import { RATE_LIMIT_POLICY } from "@/config/rate-limit-policy";
import { readRedisConfiguration } from "@/config/redis";

let redis: Redis | undefined;
function getRedis(): Redis {
  if (!redis) {
    const { url, token } = readRedisConfiguration();
    redis = new Redis({ url, token, retry: false, signal: () => AbortSignal.timeout(2000) });
  }
  return redis;
}
export { getRedis as getRateLimitRedis };

function createLimiter(max: number, windowMs: number, prefix: string) {
  let remote: Ratelimit | undefined;
  return resilientRateLimiter(prefix, max, windowMs, () => {
    remote ??= new Ratelimit({
      redis: getRedis(),
      limiter: Ratelimit.slidingWindow(max, `${windowMs} ms`),
      prefix,
      // SDK analytics logs raw provider errors internally. Application usage
      // accounting and sanitized outage events are handled separately below.
      analytics: false,
      timeout: 2500,
    });
    return remote;
  });
}

/**
 * Auth endpoints (sign-in, sign-up, password reset): 10 requests per 10 seconds per IP.
 * Prevents brute-force and credential stuffing attacks.
 */
export const authRatelimit = createLimiter(10, 10_000, "rl:auth");

/**
 * General API endpoints: 120 requests per minute per IP.
 * Prevents API abuse and excessive scraping.
 */
export const apiRatelimit = createLimiter(
  RATE_LIMIT_POLICY.api.limit,
  RATE_LIMIT_POLICY.api.windowMs,
  "rl:api",
);
/** All v1 attempts, including absent/invalid credentials, share this IP abuse ceiling. */
export const v1IpRatelimit = createLimiter(
  RATE_LIMIT_POLICY.v1Ip.limit,
  RATE_LIMIT_POLICY.v1Ip.windowMs,
  "rl:api:v1:ip",
);
export const uploadRatelimit = createLimiter(10, 60_000, "rl:upload");

/**
 * Per-API-key quota: 1,000 requests per minute, per key.
 *
 * The IP-based `apiRatelimit` above is one bucket per source IP; that's the
 * right shape for browser traffic but the wrong shape for a server-to-server
 * integration where one customer's backend may send all calls from a small
 * pool of IPs. This bucket keys off the validated key's database ID. v1 also
 * has a separate 10,000/minute IP safety ceiling shared by those integrations.
 *
 * The limit is intentionally higher than the IP-based bucket - integrations
 * legitimately burst (sync jobs, daily exports). A denied quota returns 429
 * with retry and quota metadata. Credentials and IDs are never included.
 */
export const apiKeyRatelimit = createLimiter(
  RATE_LIMIT_POLICY.apiKey.limit,
  RATE_LIMIT_POLICY.apiKey.windowMs,
  "rl:api:key",
);

/**
 * Best-effort monthly usage counter per API key. Increments on every v1 call
 * and is read by the API-key list UI to surface "X / 1,000,000 calls this
 * month". Does NOT throttle - the per-minute limiter above handles abuse.
 *
 * Stored in Redis with a 32-day TTL keyed on `usage:apikey:<id>:<YYYY-MM>`,
 * so old months age out without us having to clean them up.
 */
export async function incrementApiKeyMonthlyUsage(keyId: string): Promise<void> {
  const month = new Date().toISOString().slice(0, 7); // "YYYY-MM"
  const k = `usage:apikey:${keyId}:${month}`;
  // Pipeline: incr + set TTL on first hit. Subsequent hits incr without
  // resetting TTL (EXPIRE NX would also work but isn't supported by all
  // Upstash plans).
  const next = await getRedis().incr(k);
  if (next === 1) {
    await getRedis().expire(k, 32 * 24 * 3600);
  }
}

export async function getApiKeyMonthlyUsage(keyId: string): Promise<number> {
  const month = new Date().toISOString().slice(0, 7);
  const k = `usage:apikey:${keyId}:${month}`;
  const v = await getRedis().get<number>(k);
  return Number(v ?? 0);
}
