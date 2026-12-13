import { RedisConfigurationError } from "@/config/redis";
import { emitRateLimitEvent } from "./rate-limit-events";

export const RATE_LIMIT_BACKEND_TIMEOUT_MS = 3_000;
export const RATE_LIMIT_RETRY_MS = 30_000;
export type RateLimitFailureReason = "configuration" | "timeout" | "invalid_response" | "provider";
export class RateLimitUnavailableError extends Error {
  constructor(readonly reason: RateLimitFailureReason = "provider") {
    super("Rate limiting is temporarily unavailable. Please try again shortly.");
    this.name = "RateLimitUnavailableError";
  }
}
export class InvalidRateLimitResponseError extends Error {}
class RateLimitDeadlineError extends Error {}
const names = new Set([
  "rl:auth",
  "rl:api",
  "rl:api:v1:ip",
  "rl:api:key",
  "rl:upload",
  "auth:signin:failures:v1",
]);

async function bounded<T>(operation: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new RateLimitDeadlineError()), RATE_LIMIT_BACKEND_TIMEOUT_MS);
  });
  try {
    return await Promise.race([Promise.resolve().then(operation), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Per-instance circuit, one recovery probe, shared Redis decisions. No request data in logs. */
export function createRateLimitBackend(name: string) {
  const limiter = names.has(name) ? name : "other";
  let retryAt = 0,
    version = 0,
    degraded = false,
    probing = false,
    lastReason: RateLimitFailureReason = "provider";
  return {
    async run<T>(
      operation: () => Promise<T>,
      verifiesBackend: (value: T) => boolean = () => true,
    ): Promise<T> {
      if (degraded && (Date.now() < retryAt || probing))
        throw new RateLimitUnavailableError(lastReason);
      const attempt = version;
      const probe = degraded;
      if (probe) probing = true;
      try {
        const result = await bounded(operation);
        // A late success cannot reopen a circuit another concurrent call closed.
        if (attempt === version && degraded && verifiesBackend(result)) {
          degraded = false;
          emitRateLimitEvent("info", { event: "rate_limit.recovered", level: "info", limiter });
        }
        return result;
      } catch (error) {
        const reason: RateLimitFailureReason =
          error instanceof RedisConfigurationError
            ? "configuration"
            : error instanceof RateLimitDeadlineError
              ? "timeout"
              : error instanceof InvalidRateLimitResponseError
                ? "invalid_response"
                : error instanceof RateLimitUnavailableError
                  ? error.reason
                  : "provider";
        if (attempt === version) {
          version++;
          degraded = true;
          lastReason = reason;
          retryAt = Date.now() + RATE_LIMIT_RETRY_MS;
          const development = process.env.NODE_ENV === "development";
          const event = {
            event: "rate_limit.unavailable",
            level: development ? "warn" : "error",
            limiter,
            reason,
            policy: development ? "local_development" : "fail_closed",
            retryAfterSeconds: RATE_LIMIT_RETRY_MS / 1000,
          };
          emitRateLimitEvent(development ? "warn" : "error", event);
        }
        throw new RateLimitUnavailableError(reason);
      } finally {
        if (probe) probing = false;
      }
    },
  };
}
