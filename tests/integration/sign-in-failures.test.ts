import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { Redis } from "@upstash/redis";
import { getRateLimitRedis } from "@/server/rate-limit";
import {
  createRedisSignInFailureStore,
  signInFailureKey,
  SIGN_IN_FAILURE_SCRIPT,
  type SignInFailureStore,
} from "@/server/auth/sign-in-failures";

// Isolated Redis keys only. No PostgreSQL fixtures or application account records.
describe.skipIf(process.env.CLIENTFLOW_REDIS_TESTS !== "1")(
  "CF-057 atomic shared failure state",
  () => {
    const prefix = `cf057-test:${randomUUID()}`;
    const keys = new Set<string>();
    let redis: Redis, first: SignInFailureStore, second: SignInFailureStore;
    const email = (label: string) => {
      const address = `${label}@cf057.invalid`;
      keys.add(`${prefix}:${signInFailureKey(address)}`);
      return address;
    };
    beforeAll(() => {
      if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN)
        throw Error("Redis test credentials are required.");
      redis = getRateLimitRedis();
      const evaluate = (key: string, args: string[]) =>
        redis.eval(SIGN_IN_FAILURE_SCRIPT, [key], args);
      first = createRedisSignInFailureStore(evaluate, prefix);
      second = createRedisSignInFailureStore(evaluate, prefix);
    });
    afterAll(async () => {
      const targets = [...keys];
      if (targets.some((key) => !key.startsWith(prefix + ":")))
        throw Error("Unsafe Redis test cleanup target.");
      if (redis && targets.length) await redis.del(targets[0], ...targets.slice(1));
    });
    it("counts simultaneous failures across two store instances atomically", async () => {
      const address = email("concurrent");
      const a = await first.read(address),
        b = await second.read(address);
      expect(a.generation).toBe(b.generation);
      await Promise.all(
        Array.from({ length: 12 }, (_, i) => (i % 2 ? first : second).fail(address, a.generation)),
      );
      expect((await first.read(address)).count).toBe(12);
    });
    it("rejects stale writes and stale clears after successful recovery", async () => {
      const address = email("recovery");
      const old = await first.read(address);
      await first.fail(address, old.generation);
      await second.clear(address, old.generation);
      await first.fail(address, old.generation);
      expect((await second.read(address)).count).toBe(0);
      const current = await second.read(address);
      await second.fail(address, current.generation);
      await first.clear(address, old.generation);
      expect((await first.read(address)).count).toBe(1);
    });
    it("does not extend a failure window on reads and expires old generations", async () => {
      const address = email("expiry");
      const old = await first.read(address);
      await first.fail(address, old.generation);
      const key = `${prefix}:${signInFailureKey(address)}`;
      await redis.pexpire(key, 2000);
      const before = await redis.pttl(key);
      await second.read(address);
      expect(await redis.pttl(key)).toBeLessThanOrEqual(before);
      await redis.pexpire(key, 30);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const fresh = await second.read(address);
      expect(fresh.count).toBe(0);
      expect(fresh.generation).not.toBe(old.generation);
      await first.fail(address, old.generation);
      expect((await second.read(address)).count).toBe(0);
    });
    it("isolates identifiers while canonicalizing email case and spacing", async () => {
      const address = email("canonical"),
        foreign = email("foreign");
      const a = await first.read(address);
      await second.fail(address.toUpperCase(), a.generation);
      expect((await first.read(` ${address} `)).count).toBe(1);
      expect((await first.read(foreign)).count).toBe(0);
      await second.clear(address);
      expect((await first.read(address)).count).toBe(0);
    });
  },
);
