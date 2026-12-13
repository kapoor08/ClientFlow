import "server-only";
import { createHash, randomUUID } from "node:crypto";
import {
  RateLimitUnavailableError,
  createRateLimitBackend,
  InvalidRateLimitResponseError,
} from "@/server/rate-limit-resilience";

export const SIGN_IN_FAILURE_LIMIT = 5;
export const SIGN_IN_FAILURE_WINDOW_MS = 15 * 60_000;
export type FailureState = { count: number; generation: string; retryAfter: number };
export interface SignInFailureStore {
  read(email: string): Promise<FailureState>;
  fail(email: string, generation: string): Promise<void>;
  clear(email: string, generation?: string): Promise<void>;
}
export const signInFailureKey = (email: string) =>
  createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

/** Atomic generation checks prevent a request admitted before recovery from
 * restoring failures after a successful login/reset. Reads never extend expiry. */
export const SIGN_IN_FAILURE_SCRIPT = `
local count = tonumber(redis.call('HGET', KEYS[1], 'count'))
local generation = redis.call('HGET', KEYS[1], 'generation')
if not count or not generation then
  count = 0
  generation = ARGV[3]
  redis.call('HSET', KEYS[1], 'count', count, 'generation', generation)
  redis.call('PEXPIRE', KEYS[1], ARGV[4])
end
if ARGV[1] == 'fail' and generation == ARGV[2] then
  if count == 0 then redis.call('PEXPIRE', KEYS[1], ARGV[4]) end
  count = math.min(count + 1, 1000000)
  redis.call('HSET', KEYS[1], 'count', count)
elseif ARGV[1] == 'clear' and (ARGV[2] == '' or generation == ARGV[2]) then
  count = 0
  generation = ARGV[3]
  redis.call('HSET', KEYS[1], 'count', count, 'generation', generation)
  redis.call('PEXPIRE', KEYS[1], ARGV[4])
end
return {count, generation, redis.call('PTTL', KEYS[1])}
`;

export function createRedisSignInFailureStore(
  evaluate: (key: string, args: string[]) => Promise<unknown>,
  prefix = "auth:signin:failures:v1",
): SignInFailureStore {
  const backend = createRateLimitBackend("auth:signin:failures:v1");
  async function apply(email: string, operation: string, generation = "") {
    return backend.run(async () => {
      const result = await evaluate(`${prefix}:${signInFailureKey(email)}`, [
        operation,
        generation,
        randomUUID(),
        String(SIGN_IN_FAILURE_WINDOW_MS),
      ]);
      if (!Array.isArray(result) || result.length !== 3) throw new InvalidRateLimitResponseError();
      const [count, version, ttl] = result;
      if (
        !Number.isSafeInteger(count) ||
        count < 0 ||
        typeof version !== "string" ||
        !version ||
        !Number.isFinite(ttl) ||
        ttl < 0
      )
        throw new InvalidRateLimitResponseError();
      return { count, generation: version, retryAfter: Math.max(1, Math.ceil(ttl / 1000)) };
    });
  }
  return {
    read: (email) => apply(email, "read"),
    fail: async (email, generation) => {
      await apply(email, "fail", generation);
    },
    clear: async (email, generation) => {
      await apply(email, "clear", generation);
    },
  };
}

/** Development only. Never evict active entries to make room for new callers. */
export function createMemorySignInFailureStore(
  now = Date.now,
  maxEntries = 10_000,
): SignInFailureStore {
  const buckets = new Map<string, { count: number; generation: string; reset: number }>();
  function bucket(email: string) {
    for (const [id, state] of buckets) if (state.reset <= now()) buckets.delete(id);
    const key = signInFailureKey(email);
    let state = buckets.get(key);
    if (!state) {
      if (buckets.size >= maxEntries) throw new RateLimitUnavailableError();
      state = { count: 0, generation: randomUUID(), reset: now() + SIGN_IN_FAILURE_WINDOW_MS };
      buckets.set(key, state);
    }
    return state;
  }
  return {
    read: async (email) => {
      const state = bucket(email);
      return {
        count: state.count,
        generation: state.generation,
        retryAfter: Math.max(1, Math.ceil((state.reset - now()) / 1000)),
      };
    },
    fail: async (email, generation) => {
      const state = bucket(email);
      if (state.generation === generation) {
        if (!state.count) state.reset = now() + SIGN_IN_FAILURE_WINDOW_MS;
        state.count = Math.min(state.count + 1, 1000000);
      }
    },
    clear: async (email, generation) => {
      const state = bucket(email);
      if (!generation || generation === state.generation) {
        state.count = 0;
        state.generation = randomUUID();
        state.reset = now() + SIGN_IN_FAILURE_WINDOW_MS;
      }
    },
  };
}
