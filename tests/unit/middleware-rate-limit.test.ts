// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { RateLimitUnavailableError } from "@/server/rate-limit-resilience";

const { authLimit, apiLimit, v1Limit } = vi.hoisted(() => ({
  authLimit: vi.fn(),
  apiLimit: vi.fn(),
  v1Limit: vi.fn(),
}));
vi.mock("@/server/rate-limit", () => ({
  authRatelimit: { limit: authLimit },
  apiRatelimit: { limit: apiLimit },
  v1IpRatelimit: { limit: v1Limit },
}));
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("middleware rate limit responses", () => {
  it("replaces a sensitive incoming correlation header with a UUID", async () => {
    authLimit.mockRejectedValue(new RateLimitUnavailableError());
    const response = await middleware(
      new NextRequest("http://localhost:3000/api/auth/sign-in/email?token=secret-sentinel", {
        method: "POST",
        headers: { "x-request-id": "private@example.test?token=secret-sentinel" },
      }),
    );
    expect(response.headers.get("x-request-id")).toMatch(/^[a-f0-9-]{36}$/);
    expect(JSON.stringify([...response.headers])).not.toContain("secret-sentinel");
  });
  it.each(["/api/auth/sign-in/email", "/api/projects", "/api/v1/clients", "/api/health"])(
    "returns a correlated 503 during production outages at %s",
    async (path) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      authLimit.mockRejectedValue(new RateLimitUnavailableError());
      apiLimit.mockRejectedValue(new RateLimitUnavailableError());
      v1Limit.mockRejectedValue(new RateLimitUnavailableError());
      const response = await middleware(
        new NextRequest(`http://localhost:3000${path}`, {
          method: "POST",
          headers: { "x-request-id": "d2ceca42-a5bd-4719-a6f2-d4eda74e68aa" },
        }),
      );
      expect(response.status).toBe(503);
      expect(response.headers.get("x-request-id")).toBe("d2ceca42-a5bd-4719-a6f2-d4eda74e68aa");
      expect(response.headers.get("retry-after")).toBe("30");
      expect(await response.json()).toEqual({
        error: expect.stringContaining("temporarily unavailable"),
      });
    },
  );

  it("forwards login requests when the limiter succeeds", async () => {
    authLimit.mockResolvedValue({
      success: true,
      limit: 10,
      remaining: 9,
      reset: Date.now() + 10_000,
    });
    const response = await middleware(
      new NextRequest("http://localhost:3000/api/auth/sign-in/email", { method: "POST" }),
    );
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(apiLimit).not.toHaveBeenCalled();
  });

  it("still returns 429 when auth attempts exceed the quota", async () => {
    authLimit.mockResolvedValue({
      success: false,
      limit: 10,
      remaining: 0,
      reset: Date.now() + 10_000,
    });
    const response = await middleware(
      new NextRequest("http://localhost:3000/api/auth/sign-in/email", { method: "POST" }),
    );
    expect(response.status).toBe(429);
    expect(response.headers.get("x-ratelimit-remaining")).toBe("0");
  });
});
