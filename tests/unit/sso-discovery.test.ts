// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), fetch: vi.fn(), sign: vi.fn() }));
vi.mock("@/server/security/outbound-http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/security/outbound-http")>()),
  safeOutboundRequest: (...args: unknown[]) => mocks.fetch(...args),
  resolvePublicHttpsUrl: async (value: string) => ({ url: new URL(value) }),
}));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/db/schema", () => import("../../db/schemas/access"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return { db: drizzle((sql, params, method) => mocks.execute(sql, params, method)) };
});
vi.mock("@/server/auth/session", () => ({ getServerSession: vi.fn() }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationContextForSsoEnrollment: vi.fn(),
}));
vi.mock("@/server/security/sso-flow", () => ({
  SSO_FLOW_COOKIE: "sso_flow",
  SSO_FLOW_SECONDS: 600,
  signSsoFlow: mocks.sign,
}));

import { getSsoContextBySlug } from "@/server/security/sso";
import { GET as check } from "@/app/api/auth/sso/check/route";
import { GET as initiate } from "@/app/api/auth/sso/initiate/route";

const config = {
  enabled: true,
  providerType: "oidc",
  clientId: "client-a",
  clientSecret: "provider-secret",
  discoveryUrl: "https://idp.example/a/discovery",
};
const fixtures = [
  { slug: "agency-a", config, active: true, status: "active", deleted: false },
  {
    slug: "agency-b",
    config: { ...config, clientId: "client-b", discoveryUrl: "https://idp.example/b/discovery" },
    active: true,
    status: "active",
    deleted: false,
  },
  { slug: "suspended", config, active: false, status: "suspended", deleted: false },
  { slug: "inconsistent-suspension", config, active: true, status: "suspended", deleted: false },
  { slug: "deleted", config, active: true, status: "deleted", deleted: true },
  {
    slug: "disabled",
    config: { ...config, enabled: false },
    active: true,
    status: "active",
    deleted: false,
  },
];

function request(path: string) {
  return new NextRequest(`http://localhost:3000${path}`);
}
function queryExecution(query: string, params: unknown[]) {
  // Real Drizzle builds the SQL; execution is mocked. Assert that eligibility
  // is present in SQL before supplying rows representing the database result.
  expect(query).toContain('"organizations"."slug" = $1');
  expect(query).toContain('"organizations"."is_active" = $2');
  expect(query).toContain('"organizations"."status" = $3');
  expect(query).toContain('"organizations"."deleted_at" is null');
  expect(query).toContain("->'enabled' = 'true'::jsonb");
  expect(query.indexOf('"is_active"')).toBeLessThan(query.indexOf(" limit "));
  expect(params.slice(1, 3)).toEqual([true, "active"]);
  expect(query).not.toMatch(/organization_memberships|split_part|"user"/);
  return {
    rows: fixtures
      .filter(
        (row) =>
          row.slug === params[0] &&
          row.active &&
          row.status === "active" &&
          !row.deleted &&
          row.config.enabled === true,
      )
      .map((row) => [`id-${row.slug}`, row.slug, row.config]),
  };
}

describe("CF-007: explicit, eligible SSO workspace selection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockImplementation(queryExecution);
    mocks.sign.mockResolvedValue("signed-flow");
    mocks.fetch.mockResolvedValue(
      Response.json({
        issuer: "https://idp.example",
        jwks_uri: "https://idp.example/keys",
        authorization_endpoint: "https://idp.example/authorize",
        token_endpoint: "https://idp.example/token",
      }),
    );
    vi.stubGlobal("fetch", mocks.fetch);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(["member@shared.example", "other@shared.example", "someone@gmail.com"])(
    "requires a workspace for email-only requests (%s), without querying members or providers",
    async (email) => {
      const params = new URLSearchParams({ email });
      const availability = await check(request(`/api/auth/sso/check?${params}`));
      expect(await availability.json()).toEqual({ ssoRequired: false, organizationRequired: true });
      expect(availability.headers.get("cache-control")).toBe("no-store");
      const response = await initiate(request(`/api/auth/sso/initiate?${params}`));
      expect(response.status).toBe(303);
      const destination = new URL(response.headers.get("location")!);
      expect(destination.pathname).toBe("/auth/sso");
      expect(destination.searchParams.get("error")).toBe("organization_required");
      expect(destination.searchParams.get("email")).toBe(email);
      expect(mocks.execute).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.sign).not.toHaveBeenCalled();
    },
  );
  it.each(["agency-a", "agency-b"])(
    "selects only %s even when members share an email domain",
    async (slug) => {
      const response = await initiate(
        request(`/api/auth/sso/initiate?org=${slug}&email=member@shared.example`),
      );
      const destination = new URL(response.headers.get("location")!);
      expect(destination.origin).toBe("https://idp.example");
      expect(destination.searchParams.get("client_id")).toBe(
        slug === "agency-a" ? "client-a" : "client-b",
      );
      expect(destination.searchParams.get("login_hint")).toBe("member@shared.example");
      expect(destination.searchParams.get("redirect_uri")).toBe(
        "http://localhost:3000/api/auth/sso/callback",
      );
      expect(mocks.sign).toHaveBeenCalledWith(
        expect.objectContaining({ organizationSlug: slug, organizationId: `id-${slug}` }),
      );
    },
  );
  it.each(["suspended", "inconsistent-suspension", "deleted", "disabled", "unknown"])(
    "does not route %s to another tenant or fetch provider configuration",
    async (slug) => {
      const response = await initiate(
        request(`/api/auth/sso/initiate?org=${slug}&email=member@shared.example`),
      );
      expect(new URL(response.headers.get("location")!).searchParams.get("error")).toBe(
        "sso_not_configured",
      );
      const availability = await check(request(`/api/auth/sso/check?org=${slug}`));
      expect(await availability.json()).toEqual({
        ssoRequired: false,
        organizationRequired: false,
      });
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.sign).not.toHaveBeenCalled();
    },
  );
  it("does not expose provider credentials in the advisory response", async () => {
    const response = await check(
      request("/api/auth/sso/check?org=agency-b&email=someone@gmail.com"),
    );
    expect(await response.json()).toEqual({ ssoRequired: true, organizationRequired: false });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it.each([
    null,
    { ...config, enabled: "true" },
    { ...config, clientSecret: "" },
    { ...config, clientId: " " },
    { ...config, discoveryUrl: "bad-url" },
  ])("rejects unusable legacy configuration %j", async (ssoConfig) => {
    mocks.execute.mockResolvedValue({ rows: [["id-agency-a", "agency-a", ssoConfig]] });
    await expect(getSsoContextBySlug("agency-a")).resolves.toBeNull();
  });
  it.each(["", " ", "a".repeat(129)])(
    "rejects invalid workspace input without a query (%j)",
    async (slug) => {
      await expect(getSsoContextBySlug(slug)).resolves.toBeNull();
      expect(mocks.execute).not.toHaveBeenCalled();
    },
  );
  it("normalizes surrounding slug whitespace without changing provider identifiers", async () => {
    await expect(getSsoContextBySlug(" agency-a ")).resolves.toMatchObject({
      organizationSlug: "agency-a",
      config,
    });
  });
  it.each(["saml", "unknown"])(
    "rejects saved %s before contacting any identity provider",
    async (providerType) => {
      mocks.execute.mockResolvedValue({
        rows: [["id-agency-a", "agency-a", { ...config, providerType }]],
      });
      const response = await initiate(request("/api/auth/sso/initiate?org=agency-a"));
      expect(new URL(response.headers.get("location")!).searchParams.get("error")).toBe(
        "unsupported_protocol",
      );
      const availability = await check(request("/api/auth/sso/check?org=agency-a"));
      expect(availability.status).toBe(422);
      expect(await availability.json()).toMatchObject({
        code: "SSO_PROTOCOL_UNSUPPORTED",
        error: expect.stringContaining("Only OpenID Connect"),
      });
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.sign).not.toHaveBeenCalled();
    },
  );
  it("reports an advisory lookup failure instead of claiming no SSO requirement", async () => {
    mocks.execute.mockRejectedValue(new Error("Database unavailable"));
    const response = await check(request("/api/auth/sso/check?org=agency-a"));
    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty("ssoRequired");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
