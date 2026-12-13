// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "private-token-sentinel");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
describe("CF-058 actual limiter configuration boundaries", () => {
  it.each([
    "authRatelimit",
    "apiRatelimit",
    "v1IpRatelimit",
    "apiKeyRatelimit",
    "uploadRatelimit",
  ] as const)(
    "denies %s on missing configuration without making a provider request",
    async (name) => {
      const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(Error("No network expected"));
      const rateLimits = await import("@/server/rate-limit");
      await expect(rateLimits[name].limit("private-caller-sentinel")).rejects.toMatchObject({
        name: "RateLimitUnavailableError",
        reason: "configuration",
      });
      expect(fetch).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledOnce();
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(
        /private-token-sentinel|private-caller-sentinel/,
      );
    },
  );
  it("allows only bounded local auth requests during missing-config development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(Error("No network expected"));
    const { authRatelimit } = await import("@/server/rate-limit");
    for (let i = 0; i < 10; i++) expect((await authRatelimit.limit("ip")).success).toBe(true);
    expect((await authRatelimit.limit("ip")).success).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledOnce();
  });
});
