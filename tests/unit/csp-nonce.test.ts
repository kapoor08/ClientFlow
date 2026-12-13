// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import { deploymentSecurityHeaders } from "@/config/security-headers";
vi.mock("@/server/rate-limit", () => ({
  authRatelimit: { limit: async () => ({ success: true }) },
  apiRatelimit: { limit: async () => ({ success: true }) },
}));
afterEach(() => vi.unstubAllEnvs());
const production = () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("CSP_REPORT_ONLY", "0");
};
describe("per-request script nonces", () => {
  it("protects RSC prefetch requests without trusting a replayed nonce", async () => {
    production();
    const res = await middleware(
      new NextRequest("http://localhost/details", {
        headers: {
          rsc: "1",
          "next-router-prefetch": "1",
          purpose: "prefetch",
          "x-nonce": "replayed",
        },
      }),
    );
    expect(res.headers.get("x-middleware-request-x-nonce")).toMatch(/^[A-Za-z0-9+/]{24}$/);
    expect(res.headers.get("CDN-Cache-Control")).toBe("no-store");
    expect(res.headers.get("Vercel-CDN-Cache-Control")).toBe("no-store");
  });
  it("does not override the caching of static image responses", async () => {
    production();
    const res = await middleware(
      new NextRequest("http://localhost/illustration.svg", {
        headers: { accept: "image/svg+xml" },
      }),
    );
    expect(res.headers.get("Cache-Control")).toBeNull();
    expect(res.headers.get("Content-Security-Policy")).toContain("script-src-attr 'none'");
  });
  it("leaves API cache policy to the route while removing forged renderer headers", async () => {
    production();
    const res = await middleware(
      new NextRequest("http://localhost/api/files", { headers: { "x-nonce": "replayed" } }),
    );
    expect(res.headers.get("Cache-Control")).toBeNull();
    expect(res.headers.get("x-middleware-request-x-nonce")).not.toBe("replayed");
  });
  it("replaces forged headers and forwards the same fresh 144-bit nonce to Next and the response", async () => {
    production();
    const request = () =>
      new NextRequest("http://localhost/", {
        headers: {
          "x-nonce": "attacker",
          "content-security-policy": "script-src 'unsafe-inline'",
          "content-security-policy-report-only": "script-src *",
        },
      });
    const a = await middleware(request());
    const b = await middleware(request());
    const nonce = a.headers.get("x-middleware-request-x-nonce")!;
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{24}$/);
    expect(Buffer.from(nonce, "base64")).toHaveLength(18);
    expect(b.headers.get("x-middleware-request-x-nonce")).not.toBe(nonce);
    const csp = a.headers.get("Content-Security-Policy")!;
    expect(csp).toContain(`'nonce-${nonce}'`);
    expect(a.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
    expect(a.headers.get("x-middleware-request-content-security-policy-report-only")).toBeNull();
    expect(a.headers.get("cache-control")).toBe("private, no-store");
    expect(csp.split("; ").find((d) => d.startsWith("script-src "))).not.toContain("unsafe-inline");
    expect(csp).toContain("script-src-attr 'none'");
  });
  it.each(["/dashboard", "/status", "/auth/sign-in", "/help/file.png"])(
    "protects redirects and document paths %s",
    async (path) => {
      production();
      const res = await middleware(
        new NextRequest(`http://localhost${path}`, { headers: { accept: "text/html" } }),
      );
      expect(res.headers.get("Content-Security-Policy")).toMatch(/'nonce-[A-Za-z0-9+/]{24}'/);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    },
  );
  it("carries nonce headers through status-host rewrites", async () => {
    production();
    const res = await middleware(
      new NextRequest("http://status.localhost/history", { headers: { host: "status.localhost" } }),
    );
    expect(res.headers.get("x-middleware-rewrite")).toContain("/status/history");
    expect(res.headers.get("x-middleware-request-x-nonce")).toMatch(/^[A-Za-z0-9+/]{24}$/);
  });
  it("in report-only mode still supplies Next's enforcing request header for automatic nonces", async () => {
    production();
    vi.stubEnv("CSP_REPORT_ONLY", "1");
    const res = await middleware(new NextRequest("http://localhost/"));
    expect(res.headers.get("Content-Security-Policy")).toBeNull();
    expect(res.headers.get("Content-Security-Policy-Report-Only")).toBe(
      res.headers.get("x-middleware-request-content-security-policy"),
    );
  });
  it("strips untrusted nonce/policy headers in development without enabling a production CSP", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const res = await middleware(
      new NextRequest("http://localhost/", {
        headers: { "x-nonce": "attacker", "content-security-policy": "evil" },
      }),
    );
    expect(res.headers.get("x-middleware-request-x-nonce")).toBeNull();
    expect(res.headers.get("Content-Security-Policy")).toBeNull();
  });
  it.each(["bad'nonce", "abc", "a".repeat(23) + "\r\n", "<script>"])(
    "rejects malformed nonce %j",
    (nonce) => {
      expect(() => deploymentSecurityHeaders({ NODE_ENV: "production" }, nonce)).toThrow(
        "Invalid CSP nonce",
      );
    },
  );
});
