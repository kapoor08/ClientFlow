import { describe, it, expect } from "vitest";
import { deploymentSecurityHeaders } from "@/config/security-headers";
import { postHogEndpoints } from "@/config/posthog";

const production = { NODE_ENV: "production" };
function policy(env = {}) {
  const headers = deploymentSecurityHeaders({ ...production, ...env });
  const csp = headers.find((h) => h.key === "Content-Security-Policy")!.value;
  return Object.fromEntries(
    csp.split("; ").map((d) => {
      const [key, ...sources] = d.split(" ");
      return [key, sources];
    }),
  );
}
describe("deployment CSP", () => {
  it("permits the font stylesheet and font origin used by the actual root CSS", () => {
    const csp = policy();
    expect(csp["style-src"]).toContain("https://fonts.googleapis.com");
    expect(csp["font-src"]).toContain("https://fonts.gstatic.com");
    expect(csp["script-src"]).not.toContain("https://fonts.googleapis.com");
  });
  it("enforces in production, preserves hardening and grants no disabled feature origins", () => {
    const csp = policy();
    expect(csp["default-src"]).toEqual(["'self'"]);
    expect(csp["connect-src"]).toEqual(["'self'", "https://api.stripe.com"]);
    expect(csp["object-src"]).toEqual(["'none'"]);
    expect(csp["frame-ancestors"]).toEqual(["'none'"]);
    expect(Object.values(csp).flat().join(" ")).not.toMatch(
      /cloudflare|posthog|cloudinary|unsafe-eval|\*/,
    );
    expect(csp["script-src"]).toContain("https://js.stripe.com");
    expect(csp["script-src"]).not.toContain("'unsafe-inline'");
    expect(csp["script-src-attr"]).toEqual(["'none'"]);
  });
  it("allows only Turnstile script/frame origins when configured", () => {
    const csp = policy({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: "configured" });
    expect(csp["script-src"]).toContain("https://challenges.cloudflare.com");
    expect(csp["frame-src"]).toContain("https://challenges.cloudflare.com");
    expect(csp["connect-src"]).not.toContain("https://challenges.cloudflare.com");
  });
  it.each([
    undefined,
    "https://us.i.posthog.com",
    "https://app.posthog.com",
    "https://us.posthog.com/",
    "https://us-assets.i.posthog.com",
  ])("supports US cloud alias %s", (host) => {
    const csp = policy({ NEXT_PUBLIC_POSTHOG_KEY: "enabled", NEXT_PUBLIC_POSTHOG_HOST: host });
    expect(csp["connect-src"]).toEqual([
      "'self'",
      "https://api.stripe.com",
      "https://us.i.posthog.com",
      "https://us-assets.i.posthog.com",
    ]);
    expect(csp["script-src"]).toContain("https://us-assets.i.posthog.com");
    expect(csp["script-src"]).not.toContain("https://us.i.posthog.com");
    expect(csp["connect-src"].join(" ")).not.toContain("eu.");
  });
  it.each([
    "https://eu.i.posthog.com",
    "https://eu.posthog.com",
    "https://eu-assets.i.posthog.com",
  ])("supports EU cloud alias %s without enabling US", (host) => {
    const csp = policy({ NEXT_PUBLIC_POSTHOG_KEY: "enabled", NEXT_PUBLIC_POSTHOG_HOST: host });
    expect(csp["connect-src"]).toContain("https://eu.i.posthog.com");
    expect(csp["connect-src"]).toContain("https://eu-assets.i.posthog.com");
    expect(csp["script-src"]).toContain("https://eu-assets.i.posthog.com");
    expect(csp["connect-src"].join(" ")).not.toContain("us.");
  });
  it("preserves custom proxy paths while emitting only the normalized origin", () => {
    expect(postHogEndpoints(" https://METRICS.example.com:8443/ingest/ ")).toEqual({
      apiHost: "https://metrics.example.com:8443/ingest",
      assetHost: "https://metrics.example.com:8443/ingest",
      origins: ["https://metrics.example.com:8443"],
    });
    const csp = policy({
      NEXT_PUBLIC_POSTHOG_KEY: "enabled",
      NEXT_PUBLIC_POSTHOG_HOST: "https://metrics.example.com:8443/ingest/",
    });
    expect(csp["connect-src"]).toContain("https://metrics.example.com:8443");
    expect(csp["script-src"]).toContain("https://metrics.example.com:8443");
    expect(csp["connect-src"].join(" ")).not.toContain("/ingest");
  });
  it("keeps a same-origin proxy within self", () => {
    expect(postHogEndpoints("/ingest/")).toEqual({
      apiHost: "/ingest",
      assetHost: "/ingest",
      origins: [],
    });
    expect(
      policy({ NEXT_PUBLIC_POSTHOG_KEY: "enabled", NEXT_PUBLIC_POSTHOG_HOST: "/ingest" })[
        "connect-src"
      ],
    ).toEqual(["'self'", "https://api.stripe.com"]);
  });
  it.each([
    "",
    "/",
    "//evil.example",
    "https://user:password@metrics.example.com",
    "https://metrics.example.com?token=x",
    "https://metrics.example.com?",
    "https://metrics.example.com#",
    "https://metrics.example.com/#x",
    "https://*.posthog.com",
    "https://us.posthog.com.evil.example",
    "javascript:alert(1)",
    "data:text/html,test",
    "http://metrics.example.com",
    "http://localhost:3000",
    "https://metrics.example.com; script-src *",
    "https://metrics.example.com\r\nX-Injected: yes",
    "/ingest?redirect=x",
    "https://us.i.posthog.com/proxy",
  ])("rejects unsafe or ambiguous enabled host %j", (host) => {
    expect(() =>
      policy({ NEXT_PUBLIC_POSTHOG_KEY: "enabled", NEXT_PUBLIC_POSTHOG_HOST: host }),
    ).toThrow("NEXT_PUBLIC_POSTHOG_HOST");
  });
  it("ignores unused analytics host when disabled", () => {
    expect(() => policy({ NEXT_PUBLIC_POSTHOG_HOST: "unused-invalid-host" })).not.toThrow();
  });
  it("treats whitespace-only public keys as disabled", () => {
    const csp = policy({
      NEXT_PUBLIC_POSTHOG_KEY: "  ",
      NEXT_PUBLIC_POSTHOG_HOST: "unused-invalid-host",
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: "  ",
    });
    expect(csp["connect-src"]).toEqual(["'self'", "https://api.stripe.com"]);
    expect(csp["script-src"].join(" ")).not.toContain("cloudflare");
  });
  it("allows localhost HTTP only outside production", () => {
    expect(postHogEndpoints("http://localhost:3001/ingest", false).origins).toEqual([
      "http://localhost:3001",
    ]);
  });
  it("uses report-only solely when explicitly configured; development omits CSP and HSTS", () => {
    const headers = deploymentSecurityHeaders({ ...production, CSP_REPORT_ONLY: "1" });
    expect(headers.some((h) => h.key === "Content-Security-Policy")).toBe(false);
    expect(headers.some((h) => h.key === "Content-Security-Policy-Report-Only")).toBe(true);
    const dev = deploymentSecurityHeaders({ NODE_ENV: "development" });
    expect(dev.map((h) => h.key).join(" ")).not.toMatch(
      /Content-Security-Policy|Strict-Transport-Security/,
    );
  });
});
