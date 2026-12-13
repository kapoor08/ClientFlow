// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
const state = vi.hoisted(() => ({
  buckets: new Map<string, { count: number; reset: number }>(),
  outage: new Set<string>(),
  validate: vi.fn(),
  used: vi.fn(),
  usage: vi.fn(),
  access: vi.fn(),
  replay: vi.fn(),
}));
vi.mock("@/server/rate-limit", async () => {
  const { resilientRateLimiter } = await import("@/server/rate-limit-resilience");
  const { RATE_LIMIT_POLICY: p } = await import("@/config/rate-limit-policy");
  const make = (name: string, max: number, windowMs: number) =>
    resilientRateLimiter(name, max, windowMs, () => ({
      limit: async (key: string) => {
        if (state.outage.has(name)) throw Error("Provider unavailable");
        const id = JSON.stringify([name, key]);
        const now = Date.now();
        let bucket = state.buckets.get(id);
        if (!bucket || bucket.reset <= now) {
          bucket = { count: 0, reset: now + windowMs };
          state.buckets.set(id, bucket);
        }
        bucket.count++;
        return {
          success: bucket.count <= max,
          limit: max,
          remaining: Math.max(0, max - bucket.count),
          reset: bucket.reset,
        };
      },
    }));
  return {
    authRatelimit: make("auth", 10, 10000),
    apiRatelimit: make("api", p.api.limit, p.api.windowMs),
    v1IpRatelimit: make("v1-ip", p.v1Ip.limit, p.v1Ip.windowMs),
    apiKeyRatelimit: make("key", p.apiKey.limit, p.apiKey.windowMs),
    incrementApiKeyMonthlyUsage: state.usage,
  };
});
vi.mock("@/server/auth/api-key-auth", () => ({
  validateApiKey: state.validate,
  markApiKeyUsed: state.used,
}));
vi.mock("@/server/auth/organization-api-access", () => ({
  assertOrganizationApiAccess: state.access,
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: async () => null }));
vi.mock("@/server/api/v1-with-idempotency", () => ({ withIdempotency: state.replay }));
vi.mock("@/server/db/client", () => {
  const query = {
    from: () => query,
    leftJoin: () => query,
    where: () => query,
    orderBy: () => query,
    limit: () => query,
    offset: async () => [],
  };
  return { db: { select: () => query } };
});
import { middleware } from "@/middleware";
import { GET as clientsGet, POST as clientsPost } from "@/app/api/v1/clients/route";
import { GET as projectsGet, POST as projectsPost } from "@/app/api/v1/projects/route";
import { GET as tasksGet, POST as tasksPost } from "@/app/api/v1/tasks/route";
import { GET as invoicesGet } from "@/app/api/v1/invoices/route";
import { v1IpRatelimit } from "@/server/rate-limit";
import { rateLimitHeaders } from "@/server/rate-limit-headers";
const now = new Date("2026-12-05T12:00:00Z");
function request(key: string | null = "A", path = "/api/v1/clients", method = "GET") {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: {
      "x-real-ip": "203.0.113.8",
      "x-request-id": "shared-correlation",
      ...(key === null ? {} : { "x-api-key": key }),
      "content-type": "application/json",
    },
    ...(method === "POST"
      ? {
          body: JSON.stringify({
            name: "Test",
            title: "Test",
            projectId: "project",
            clientId: "client",
          }),
        }
      : {}),
  });
}
async function dispatch(key: string | null = "A", path = "/api/v1/clients", handler = clientsGet) {
  const req = request(key, path);
  const edge = await middleware(req);
  return {
    edge,
    response: edge.headers.get("x-middleware-next") === "1" ? await handler(req) : edge,
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  state.buckets.clear();
  state.outage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.stubEnv("NODE_ENV", "production");
  state.validate.mockImplementation(async (key: string) =>
    ["A", "B"].includes(key) ? { keyId: key, organizationId: `org-${key}` } : null,
  );
  state.access.mockResolvedValue(undefined);
  state.used.mockResolvedValue(undefined);
  state.usage.mockResolvedValue(undefined);
  state.replay.mockImplementation(async () =>
    NextResponse.json(
      { id: "cached" },
      {
        status: 201,
        headers: { "idempotency-replayed": "true", "X-RateLimit-Remaining": "stale" },
      },
    ),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
describe("CF-056 layered v1 quotas", () => {
  it("clamps elapsed retry windows and omits retry advice on allowed requests", () => {
    const result = { limit: 1000, remaining: -1, reset: now.getTime() - 5000 };
    expect(rateLimitHeaders(result, "api-key", true)).toMatchObject({
      "Retry-After": "1",
      "X-RateLimit-Remaining": "0",
    });
    expect(rateLimitHeaders(result, "api-key")).not.toHaveProperty("Retry-After");
  });
  it("accepts two independent 1,000-request key quotas behind one IP", async () => {
    const keys = Array.from({ length: 1000 }, (_, i) => (i < 500 ? ["A", "B"] : ["A"])).flat();
    for (let start = 0; start < keys.length; start += 32) {
      const responses = await Promise.all(
        keys.slice(start, start + 32).map((key) => dispatch(key)),
      );
      for (const { edge, response } of responses) {
        expect(response.status).toBe(200);
        expect(edge.headers.get("X-RateLimit-IP-Limit")).toBe("10000");
        expect(response.headers.get("X-RateLimit-Limit")).toBe("1000");
        expect(response.headers.get("X-RateLimit-Scope")).toBe("api-key");
      }
    }
    const a = await dispatch("A");
    expect(a.response.status).toBe(429);
    expect(a.response.headers.get("Retry-After")).toBe("60");
    expect(a.response.headers.get("X-RateLimit-Remaining")).toBe("0");
    const b = await dispatch("B");
    expect(b.response.status).toBe(200);
    expect(b.response.headers.get("X-RateLimit-Remaining")).toBe("499");
    for (let start = 0; start < 499; start += 32) {
      const results = await Promise.all(
        Array.from({ length: Math.min(32, 499 - start) }, () => dispatch("B")),
      );
      expect(results.every((r) => r.response.status === 200)).toBe(true);
    }
    expect((await dispatch("B")).response.status).toBe(429);
    expect(state.usage).toHaveBeenCalledTimes(2000);
    expect(state.used).toHaveBeenCalledTimes(2000);
    vi.setSystemTime(now.getTime() + 60_000);
    const renewed = await dispatch("A");
    expect(renewed.response.status).toBe(200);
    expect(renewed.response.headers.get("X-RateLimit-Remaining")).toBe("999");
  }, 15000);
  it.each(["/api/v10/clients", "/api/v1-other/clients", "/api/v2/clients", "/api/clients"])(
    "does not exempt %s through a forged key header",
    async (path) => {
      for (let i = 0; i < 120; i++)
        expect((await middleware(request("forged", path))).status).toBe(200);
      const blocked = await middleware(request("forged", path));
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("X-RateLimit-Limit")).toBe("120");
      expect(state.validate).not.toHaveBeenCalled();
    },
  );
  it.each([null, "invalid"])(
    "protects absent/invalid credentials with the v1 IP ceiling (%s)",
    async (key) => {
      const invalid = await dispatch(key);
      expect(invalid.response.status).toBe(401);
      expect(invalid.edge.headers.get("X-RateLimit-Scope")).toBe("ip");
      for (let i = 1; i < 10_000; i++) await v1IpRatelimit.limit("203.0.113.8");
      state.validate.mockClear();
      const blocked = await dispatch(key);
      expect(blocked.response.status).toBe(429);
      expect(blocked.response.headers.get("X-RateLimit-Scope")).toBe("ip");
      expect(blocked.response.headers.get("X-RateLimit-Limit")).toBe("10000");
      expect(blocked.response.headers.get("Retry-After")).toBe("60");
      expect(state.validate).not.toHaveBeenCalled();
      expect(state.usage).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["clients", clientsGet, "GET"],
    ["projects", projectsGet, "GET"],
    ["tasks", tasksGet, "GET"],
    ["invoices", invoicesGet, "GET"],
    ["clients", clientsPost, "POST"],
    ["projects", projectsPost, "POST"],
    ["tasks", tasksPost, "POST"],
  ] as const)("returns live quota headers for %s", async (path, run, method) => {
    const response = await run(request("A", `/api/v1/${path}`, method));
    expect(response.status).toBe(method === "POST" ? 201 : 200);
    expect(response.headers.get("X-RateLimit-Remaining")).toBe("999");
    expect(response.headers.get("X-RateLimit-Reset")).toBe(String(now.getTime() + 60000));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Retry-After")).toBeNull();
    if (method === "POST") expect(response.headers.get("idempotency-replayed")).toBe("true");
  });
  it("preserves quota headers on validation errors and separates simultaneous requests", async () => {
    const results = await Promise.all([dispatch("A", "/api/v1/clients?limit=0"), dispatch("B")]);
    expect(results[0].response.status).toBe(422);
    for (const result of results)
      expect(result.response.headers.get("X-RateLimit-Remaining")).toBe("999");
    expect((await dispatch("A")).response.headers.get("X-RateLimit-Remaining")).toBe("998");
    expect((await dispatch("B")).response.headers.get("X-RateLimit-Remaining")).toBe("998");
  });
  it.each(["v1-ip", "key"])("fails closed when the %s provider is unavailable", async (scope) => {
    state.outage.add(scope);
    const { response } = await dispatch();
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(response.headers.get("X-RateLimit-Remaining")).toBeNull();
    expect(state.usage).not.toHaveBeenCalled();
    expect(state.used).not.toHaveBeenCalled();
  });
});
