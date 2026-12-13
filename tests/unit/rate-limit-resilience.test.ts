// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimitUnavailableError, resilientRateLimiter } from "@/server/rate-limit-resilience";

describe("rate limiter outages", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("preserves successful and denied Redis responses", async () => {
    const response = { success: false, limit: 10, remaining: 0, reset: Date.now() + 10_000 };
    const limit = vi.fn().mockResolvedValue(response);
    const limiter = resilientRateLimiter("auth", 10, 10_000, () => ({ limit }));
    expect(await limiter.limit("ip")).toBe(response);
    response.success = true;
    expect(await limiter.limit("ip")).toBe(response);
  });

  it("allows development login during a fetch failure but retains limits and expiry", async () => {
    const limit = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const limiter = resilientRateLimiter("auth", 2, 10_000, () => ({ limit }));
    expect((await limiter.limit("ip")).success).toBe(true);
    expect((await limiter.limit("ip")).success).toBe(true);
    expect((await limiter.limit("ip")).success).toBe(false);
    expect((await limiter.limit("another-ip")).success).toBe(true);
    expect(limit).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect((await limiter.limit("ip")).success).toBe(true);
    expect(limit).toHaveBeenCalledTimes(1);
  });

  it("retries Redis after the cooldown", async () => {
    const limit = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ success: true, limit: 10, remaining: 9, reset: 999 });
    const limiter = resilientRateLimiter("auth", 10, 10_000, () => ({ limit }));
    await limiter.limit("ip");
    vi.advanceTimersByTime(30_000);
    expect((await limiter.limit("ip")).reset).toBe(999);
    expect(limit).toHaveBeenCalledTimes(2);
  });

  it("handles missing credentials or constructor failures in development", async () => {
    const limiter = resilientRateLimiter("auth", 1, 10_000, () => {
      throw new Error("missing credentials");
    });
    expect((await limiter.limit("ip")).success).toBe(true);
    expect((await limiter.limit("ip")).success).toBe(false);
  });

  it("keeps development quotas separate between identifiers", async () => {
    const limiter = resilientRateLimiter("email", 5, 900_000, () => {
      throw new Error("offline");
    });
    for (let i = 0; i < 5; i++) expect((await limiter.limit("a@example.com")).success).toBe(true);
    expect((await limiter.limit("a@example.com")).success).toBe(false);
    expect((await limiter.limit("b@example.com")).success).toBe(true);
    vi.advanceTimersByTime(900_000);
    expect((await limiter.limit("a@example.com")).success).toBe(true);
  });

  it.each(["production", "test"])("never falls back in %s", async (env) => {
    vi.stubEnv("NODE_ENV", env);
    const limiter = resilientRateLimiter("auth", 10, 10_000, () => {
      throw new Error("offline");
    });
    await expect(limiter.limit("ip")).rejects.toBeInstanceOf(RateLimitUnavailableError);
  });

  it("rejects the SDK's fail-open timeout in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const limit = vi
      .fn()
      .mockResolvedValue({ success: true, limit: 0, remaining: 0, reset: 0, reason: "timeout" });
    const limiter = resilientRateLimiter("auth", 10, 10_000, () => ({ limit }));
    await expect(limiter.limit("ip")).rejects.toBeInstanceOf(RateLimitUnavailableError);
  });
});
