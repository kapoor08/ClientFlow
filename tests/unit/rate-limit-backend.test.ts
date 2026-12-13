// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resilientRateLimiter, RateLimitUnavailableError } from "@/server/rate-limit-resilience";
import { createRateLimitBackend, RATE_LIMIT_BACKEND_TIMEOUT_MS } from "@/server/rate-limit-backend";
import { RedisConfigurationError } from "@/config/redis";
const result = () => ({ success: true, limit: 10, remaining: 9, reset: Date.now() + 60000 });
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
describe("CF-058 bounded limiter failures and recovery", () => {
  it("preserves rejection and recovery when the monitoring sink throws", async () => {
    vi.mocked(console.error).mockImplementation(() => {
      throw Error("log sink failed");
    });
    vi.mocked(console.info).mockImplementation(() => {
      throw Error("log sink failed");
    });
    const backend = createRateLimitBackend("rl:auth");
    await expect(
      backend.run(async () => {
        throw Error("provider failed");
      }),
    ).rejects.toBeInstanceOf(RateLimitUnavailableError);
    await vi.advanceTimersByTimeAsync(30000);
    expect(await backend.run(async () => "healthy")).toBe("healthy");
  });
  it("does not mistake an SDK cached quota denial for Redis recovery", async () => {
    const remote = vi
      .fn()
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValueOnce({ ...result(), success: false, remaining: 0, reason: "cacheBlock" })
      .mockResolvedValue(result());
    const limit = resilientRateLimiter("rl:api", 10, 60000, () => ({ limit: remote }));
    await expect(limit.limit("initial")).rejects.toBeInstanceOf(RateLimitUnavailableError);
    await vi.advanceTimersByTimeAsync(30000);
    expect((await limit.limit("cached-denial")).success).toBe(false);
    expect(console.info).not.toHaveBeenCalled();
    expect((await limit.limit("fresh-probe")).success).toBe(true);
    expect(console.info).toHaveBeenCalledOnce();
    expect(remote).toHaveBeenCalledTimes(3);
  });
  it("times out an SDK operation that never settles, closes the circuit and probes recovery once", async () => {
    const remote = vi
      .fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValue(result());
    const limit = resilientRateLimiter("rl:auth", 10, 10000, () => ({ limit: remote }));
    const rejected = expect(limit.limit("private-ip-sentinel")).rejects.toMatchObject({
      reason: "timeout",
    });
    await vi.advanceTimersByTimeAsync(RATE_LIMIT_BACKEND_TIMEOUT_MS);
    await rejected;
    await expect(limit.limit("another-ip")).rejects.toBeInstanceOf(RateLimitUnavailableError);
    expect(remote).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30000);
    let release!: (value: ReturnType<typeof result>) => void;
    remote.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const probe = limit.limit("probe");
    await vi.advanceTimersByTimeAsync(0);
    await expect(limit.limit("stampede")).rejects.toBeInstanceOf(RateLimitUnavailableError);
    expect(remote).toHaveBeenCalledTimes(2);
    release(result());
    expect((await probe).success).toBe(true);
    expect(console.info).toHaveBeenCalledTimes(1);
    expect((await limit.limit("normal")).success).toBe(true);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "private-ip-sentinel",
    );
  });
  it("retains development quotas through an SDK hang and fallback cooldown", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const remote = vi.fn(() => new Promise<ReturnType<typeof result>>(() => {}));
    const limit = resilientRateLimiter("rl:auth", 1, 60000, () => ({ limit: remote }));
    const first = limit.limit("key");
    await vi.advanceTimersByTimeAsync(3000);
    expect((await first).success).toBe(true);
    expect((await limit.limit("key")).success).toBe(false);
    expect(remote).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });
  it.each([
    null,
    {},
    { success: true, limit: 0, remaining: 0, reset: 0 },
    { ...result(), remaining: NaN },
    { ...result(), remaining: 11 },
    { ...result(), reset: Infinity },
    { ...result(), reason: "cacheBlock" },
  ])("rejects malformed provider decisions (%#)", async (response) => {
    const limit = resilientRateLimiter("rl:api", 10, 60000, () => ({
      limit: vi.fn().mockResolvedValue(response),
    }));
    await expect(limit.limit("key")).rejects.toMatchObject({ reason: "invalid_response" });
  });
  it("does not reopen a failed circuit when an older concurrent request succeeds", async () => {
    const backend = createRateLimitBackend("rl:api");
    let resolve!: (value: string) => void;
    const old = backend.run(
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
    );
    await vi.advanceTimersByTimeAsync(0);
    await expect(
      backend.run(async () => {
        throw Error("provider-secret");
      }),
    ).rejects.toBeInstanceOf(RateLimitUnavailableError);
    resolve("valid older decision");
    expect(await old).toBe("valid older decision");
    const remote = vi.fn(async () => "not called");
    await expect(backend.run(remote)).rejects.toBeInstanceOf(RateLimitUnavailableError);
    expect(remote).not.toHaveBeenCalled();
    expect(console.info).not.toHaveBeenCalled();
  });
  it("does not log raw failures, key values, URLs or arbitrary limiter labels", async () => {
    const backend = createRateLimitBackend("email-private-sentinel@example.com");
    await expect(
      backend.run(async () => {
        throw new RedisConfigurationError(["UPSTASH_REDIS_REST_TOKEN"]);
      }),
    ).rejects.toMatchObject({ reason: "configuration" });
    for (let i = 0; i < 20; i++)
      await expect(backend.run(async () => "no provider call")).rejects.toBeInstanceOf(
        RateLimitUnavailableError,
      );
    expect(console.error).toHaveBeenCalledTimes(1);
    const event = JSON.parse(vi.mocked(console.error).mock.calls[0][0]);
    expect(event).toMatchObject({
      limiter: "other",
      reason: "configuration",
      policy: "fail_closed",
      retryAfterSeconds: 30,
    });
    expect(JSON.stringify(event)).not.toContain("private-sentinel");
    await vi.advanceTimersByTimeAsync(30000);
    await expect(
      backend.run(async () => {
        throw Error("https://private-provider.invalid/token-secret");
      }),
    ).rejects.toBeInstanceOf(RateLimitUnavailableError);
    expect(console.error).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(
      /private-provider|token-secret/,
    );
  });
  it("ignores late rejection after timeout without unhandled errors or another alert", async () => {
    const backend = createRateLimitBackend("rl:upload");
    let reject!: (error: Error) => void;
    const operation = backend.run(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        }),
    );
    const caught = expect(operation).rejects.toBeInstanceOf(RateLimitUnavailableError);
    await vi.advanceTimersByTimeAsync(3000);
    await caught;
    reject(Error("late-secret"));
    await vi.advanceTimersByTimeAsync(0);
    expect(console.error).toHaveBeenCalledTimes(1);
  });
});
