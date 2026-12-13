import {
  createRateLimitBackend,
  InvalidRateLimitResponseError,
  RateLimitUnavailableError,
} from "./rate-limit-backend";
export {
  createRateLimitBackend,
  InvalidRateLimitResponseError,
  RateLimitUnavailableError,
} from "./rate-limit-backend";

type LimitResult = {
  success: boolean;
  limit: number;
  remaining: number;
  reset: number;
  reason?: string;
};

/** Local limits are development-only: they cannot coordinate multiple servers. */
export function resilientRateLimiter(
  name: string,
  max: number,
  windowMs: number,
  remote: () => { limit: (key: string) => Promise<LimitResult> },
) {
  const buckets = new Map<string, { count: number; reset: number }>();
  const backend = createRateLimitBackend(name);

  function localLimit(key: string): LimitResult {
    const now = Date.now();
    for (const [id, bucket] of buckets) {
      if (bucket.reset <= now) buckets.delete(id);
    }
    let bucket = buckets.get(key);
    if (!bucket) {
      // Bound memory without evicting active limits and allowing a bypass.
      if (buckets.size >= 10_000) {
        return { success: false, limit: max, remaining: 0, reset: now + windowMs };
      }
      bucket = { count: 0, reset: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count++;
    return {
      success: bucket.count <= max,
      limit: max,
      remaining: Math.max(0, max - bucket.count),
      reset: bucket.reset,
    };
  }

  return {
    async limit(key: string): Promise<LimitResult> {
      const development = process.env.NODE_ENV === "development";
      // Count all development attempts so an outage cannot reset a local quota.
      const local = development ? localLimit(key) : undefined;
      try {
        return await backend.run(
          async () => {
            const result = await remote().limit(key);
            // Upstash's built-in timeout otherwise returns success:true.
            if (result?.reason === "timeout") throw new RateLimitUnavailableError("timeout");
            if (
              !result ||
              typeof result.success !== "boolean" ||
              !Number.isSafeInteger(result.limit) ||
              result.limit < 0 ||
              !Number.isSafeInteger(result.remaining) ||
              result.remaining < 0 ||
              result.remaining > result.limit ||
              !Number.isSafeInteger(result.reset) ||
              result.reset < 0 ||
              (result.success && result.limit === 0) ||
              (result.reason === "cacheBlock" && (result.success || result.remaining !== 0))
            )
              throw new InvalidRateLimitResponseError();
            return result;
          },
          (result) => result.reason !== "cacheBlock",
        );
      } catch (error) {
        if (!development) throw error;
        return local!;
      }
    },
  };
}
