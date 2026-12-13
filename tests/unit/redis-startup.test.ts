// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { readRedisConfiguration, RedisConfigurationError } from "@/config/redis";
import { validateRateLimitStartup } from "@/server/rate-limit-startup";
import { register } from "@/instrumentation";
const valid = {
  UPSTASH_REDIS_REST_URL: "https://redis.example.invalid/",
  UPSTASH_REDIS_REST_TOKEN: "private-token-sentinel",
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
describe("CF-058 Redis startup configuration", () => {
  it("keeps the configuration policy intact if logging fails", () => {
    vi.spyOn(console, "error").mockImplementation(() => {
      throw Error("log sink failed");
    });
    vi.spyOn(console, "warn").mockImplementation(() => {
      throw Error("log sink failed");
    });
    expect(() => validateRateLimitStartup({ NODE_ENV: "production" })).toThrow(
      RedisConfigurationError,
    );
    expect(() => validateRateLimitStartup({ NODE_ENV: "development" })).not.toThrow();
  });
  it("accepts an HTTPS origin and keeps credentials separate", () => {
    expect(readRedisConfiguration(valid)).toEqual({
      url: "https://redis.example.invalid",
      token: valid.UPSTASH_REDIS_REST_TOKEN,
    });
  });
  it.each([
    {},
    { ...valid, UPSTASH_REDIS_REST_URL: "" },
    { ...valid, UPSTASH_REDIS_REST_TOKEN: "" },
    { ...valid, UPSTASH_REDIS_REST_TOKEN: " token " },
    { ...valid, UPSTASH_REDIS_REST_TOKEN: "line\nbreak" },
    { ...valid, UPSTASH_REDIS_REST_URL: "http://redis.example.invalid" },
    {
      ...valid,
      UPSTASH_REDIS_REST_URL: "https://user:private-token-sentinel@redis.example.invalid",
    },
    { ...valid, UPSTASH_REDIS_REST_URL: "https://redis.example.invalid/path" },
    {
      ...valid,
      UPSTASH_REDIS_REST_URL: "https://redis.example.invalid?token=private-token-sentinel",
    },
    { ...valid, UPSTASH_REDIS_REST_URL: "https://redis.example.invalid#secret" },
    { ...valid, UPSTASH_REDIS_REST_URL: " invalid-private-url " },
  ])("rejects missing or malformed configuration without leaking values (%#)", (env) => {
    try {
      readRedisConfiguration(env);
      throw Error("Expected configuration rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(RedisConfigurationError);
      expect(JSON.stringify(error)).not.toMatch(
        /private-token-sentinel|redis.example.invalid|invalid-private-url/,
      );
      expect((error as Error).message).not.toMatch(
        /private-token-sentinel|redis.example.invalid|invalid-private-url/,
      );
    }
  });
  it.each(["production", "test"])("rejects invalid startup configuration in %s", (NODE_ENV) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => validateRateLimitStartup({ NODE_ENV })).toThrow(RedisConfigurationError);
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
      event: "rate_limit.configuration_invalid",
      policy: "fail_closed",
    });
  });
  it("allows development with a clear local-only warning", () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => validateRateLimitStartup({ NODE_ENV: "development" })).not.toThrow();
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ policy: "local_development" });
  });
  it.each(["nodejs", "edge"])(
    "runs validation through Next register in %s without a Redis network probe",
    async (runtime) => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("NEXT_RUNTIME", runtime);
      vi.stubEnv("UPSTASH_REDIS_REST_URL", valid.UPSTASH_REDIS_REST_URL);
      vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", valid.UPSTASH_REDIS_REST_TOKEN);
      const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(Error("No network expected"));
      await register();
      expect(fetch).not.toHaveBeenCalled();
      vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
      vi.spyOn(console, "error").mockImplementation(() => {});
      await expect(register()).rejects.toBeInstanceOf(RedisConfigurationError);
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});
