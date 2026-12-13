// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { UnsupportedSsoProtocolError } from "@/schemas/sso";
const mocks = vi.hoisted(() => ({
  flow: vi.fn(),
  context: vi.fn(),
  discovery: vi.fn(),
  exchange: vi.fn(),
  verify: vi.fn(),
  resolve: vi.fn(),
  link: vi.fn(),
  current: vi.fn(),
  complete: vi.fn(),
  attest: vi.fn(),
  org: vi.fn(),
  sign: vi.fn(),
  databaseWrite: vi.fn(),
}));
vi.mock("@/server/security/sso", () => ({
  getSsoContextBySlug: mocks.context,
  discoverOidcEndpoints: mocks.discovery,
  exchangeCodeForTokens: mocks.exchange,
  verifyIdToken: mocks.verify,
  buildOidcAuthorizationUrl: () => "https://idp.example/authorize",
}));
vi.mock("@/server/security/sso-flow", () => ({
  SSO_FLOW_COOKIE: "sso_flow",
  SSO_FLOW_SECONDS: 600,
  verifySsoFlow: mocks.flow,
  signSsoFlow: mocks.sign,
}));
vi.mock("@/server/security/sso-identity", () => ({
  resolveSsoIdentity: mocks.resolve,
  linkSsoIdentity: mocks.link,
}));
vi.mock("@/server/auth/session", () => ({ getServerSession: mocks.current }));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.org,
  getOrganizationContextForSsoEnrollment: mocks.org,
}));
vi.mock("@/server/auth/active-org", () => ({ ACTIVE_ORG_COOKIE: "active_org_id" }));
vi.mock("@/server/auth/auth", () => ({
  auth: { api: { completeSsoSignIn: mocks.complete, attestSsoSession: mocks.attest } },
}));
vi.mock("@/server/db/client", () => ({
  db: {
    insert: mocks.databaseWrite,
    update: mocks.databaseWrite,
    delete: mocks.databaseWrite,
  },
}));
import { GET as callback } from "@/app/api/auth/sso/callback/route";
import { GET as initiate, POST as startLink } from "@/app/api/auth/sso/initiate/route";

const flow = {
  intent: "login",
  state: "state",
  nonce: "nonce",
  organizationId: "org-a",
  organizationSlug: "agency",
  issuer: "https://idp.example",
  clientId: "client",
  discoveryUrl: "https://idp.example/discovery",
};
const claims = { sub: "external-user", email: "victim@example.com", email_verified: true };
function request() {
  return new NextRequest("http://localhost:3000/api/auth/sso/callback?code=code&state=state", {
    headers: { cookie: "sso_flow=signed-token" },
  });
}
const error = (response: Response) =>
  new URL(response.headers.get("location")!).searchParams.get("error");

describe("SSO callback account boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.flow.mockResolvedValue({ ...flow });
    mocks.context.mockResolvedValue({
      organizationId: "org-a",
      organizationSlug: "agency",
      config: {
        clientId: "client",
        clientSecret: "secret",
        discoveryUrl: "https://idp.example/discovery",
      },
    });
    mocks.discovery.mockResolvedValue({
      issuer: flow.issuer,
      jwks_uri: "https://idp.example/keys",
      token_endpoint: "https://idp.example/token",
    });
    mocks.exchange.mockResolvedValue({ id_token: "signed-id-token" });
    mocks.verify.mockResolvedValue(claims);
    mocks.resolve.mockResolvedValue(null);
    mocks.current.mockResolvedValue(null);
    mocks.complete.mockResolvedValue(Response.json({ ok: true }));
    mocks.attest.mockResolvedValue(Response.json({ ok: true }));
    mocks.link.mockResolvedValue(undefined);
    mocks.sign.mockResolvedValue("signed-flow");
    mocks.org.mockResolvedValue({ organizationSlug: "agency" });
    mocks.databaseWrite.mockImplementation(() => {
      throw new Error("Callback must not write account/session tables directly.");
    });
  });
  it.each(["login", "link"])(
    "rejects unsupported protocols during %s callback before identity/session writes",
    async (intent) => {
      mocks.flow.mockResolvedValue({ ...flow, intent, userId: "member", sessionId: "original" });
      mocks.context.mockRejectedValue(new UnsupportedSsoProtocolError());
      expect(error(await callback(request()))).toBe("unsupported_protocol");
      expect(mocks.exchange).not.toHaveBeenCalled();
      expect(mocks.link).not.toHaveBeenCalled();
      expect(mocks.complete).not.toHaveBeenCalled();
      expect(mocks.attest).not.toHaveBeenCalled();
    },
  );
  it("rejects an unlinked identity despite a matching global email, without any writes", async () => {
    expect(error(await callback(request()))).toBe("identity_not_linked");
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.link).not.toHaveBeenCalled();
  });
  it("creates a session only for the identity resolver's authorized user", async () => {
    mocks.resolve.mockResolvedValue({ id: "linked-user", email: "member@example.com" });
    const response = await callback(request());
    expect(mocks.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          userId: "linked-user",
          organizationId: "org-a",
          clientId: "client",
          discoveryUrl: flow.discoveryUrl,
        }),
        asResponse: true,
        headers: expect.any(Headers),
      }),
    );
    expect(response.cookies.get("active_org_id")?.value).toBe("org-a");
    expect(mocks.link).not.toHaveBeenCalled();
    expect(mocks.databaseWrite).not.toHaveBeenCalled();
  });
  it("preserves every auth cookie on the final redirect alongside organization and flow cookies", async () => {
    mocks.resolve.mockResolvedValue({ id: "linked-user" });
    const completion = Response.json({ ok: true });
    const tokenCookie =
      "__Secure-better-auth.session_token=signed-token; Path=/; Secure; HttpOnly; SameSite=Lax";
    const cacheCookie =
      "__Secure-better-auth.session_data.0=chunk; Path=/; Secure; HttpOnly; SameSite=Lax";
    completion.headers.append("set-cookie", tokenCookie);
    completion.headers.append("set-cookie", cacheCookie);
    mocks.complete.mockResolvedValue(completion);
    const response = await callback(request());
    const cookies = response.headers.getSetCookie();
    expect(cookies).toContain(tokenCookie);
    expect(cookies).toContain(cacheCookie);
    expect(cookies.some((cookie) => cookie.startsWith("active_org_id=org-a"))).toBe(true);
    expect(response.cookies.get("sso_flow")?.value).toBe("");
    expect(new Date(response.cookies.get("sso_flow")!.expires!).getTime()).toBe(0);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("signed-token");
  });
  it.each([401, 500])(
    "rejects session-completion failure %s without forwarding auth cookies",
    async (status) => {
      mocks.resolve.mockResolvedValue({ id: "linked-user" });
      mocks.complete.mockResolvedValue(
        Response.json(
          { error: "failed" },
          {
            status,
            headers: { "set-cookie": "better-auth.session_token=must-not-forward; Path=/" },
          },
        ),
      );
      const response = await callback(request());
      expect(error(response)).toBe("callback_failed");
      expect(
        response.headers
          .getSetCookie()
          .some((cookie) => cookie.startsWith("better-auth.session_token=")),
      ).toBe(false);
    },
  );
  it("requires the existing MFA sign-in flow instead of bypassing the second factor", async () => {
    mocks.resolve.mockResolvedValue({ id: "linked-user" });
    mocks.complete.mockResolvedValue(Response.json({ code: "SSO_MFA_REQUIRED" }, { status: 403 }));
    expect(error(await callback(request()))).toBe("mfa_sign_in_required");
  });
  it("rejects invalid signed state before exchanging credentials", async () => {
    mocks.flow.mockRejectedValue(new Error("signature"));
    await callback(request());
    expect(mocks.exchange).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
  });
  it("rejects returned state mismatch", async () => {
    mocks.flow.mockResolvedValue({ ...flow, state: "other" });
    expect(error(await callback(request()))).toBe("state_mismatch");
    expect(mocks.exchange).not.toHaveBeenCalled();
  });
  it("rejects an issuer change during the flow", async () => {
    mocks.discovery.mockResolvedValue({ issuer: "https://attacker.example" });
    expect(error(await callback(request()))).toBe("identity_provider_changed");
    expect(mocks.exchange).not.toHaveBeenCalled();
  });
  it("rejects replacing discovery with an attacker endpoint even if issuer/client are unchanged", async () => {
    const ctx = await mocks.context();
    mocks.context.mockResolvedValue({
      ...ctx,
      config: { ...ctx.config, discoveryUrl: "https://attacker.example/discovery" },
    });
    expect(error(await callback(request()))).toBe("sso_not_configured");
    expect(mocks.exchange).not.toHaveBeenCalled();
  });
  it("rejects organization or client configuration changes", async () => {
    mocks.context.mockResolvedValue({ organizationId: "org-b", config: { clientId: "client" } });
    expect(error(await callback(request()))).toBe("sso_not_configured");
    expect(mocks.exchange).not.toHaveBeenCalled();
  });
  it.each(["login", "link"])(
    "rejects %s when the selected workspace becomes ineligible before callback",
    async (intent) => {
      mocks.flow.mockResolvedValue({ ...flow, intent, userId: "member", sessionId: "original" });
      mocks.context.mockResolvedValue(null);
      expect(error(await callback(request()))).toBe("sso_not_configured");
      expect(mocks.exchange).not.toHaveBeenCalled();
      expect(mocks.link).not.toHaveBeenCalled();
      expect(mocks.complete).not.toHaveBeenCalled();
      expect(mocks.attest).not.toHaveBeenCalled();
    },
  );
  it("rejects userinfo-only responses rather than trusting an email assertion", async () => {
    mocks.exchange.mockResolvedValue({ access_token: "token" });
    expect(error(await callback(request()))).toBe("invalid_identity");
    expect(mocks.resolve).not.toHaveBeenCalled();
  });
  it.each(["login", "link"])(
    "verification failure prevents all %s identity/session writes",
    async (intent) => {
      mocks.flow.mockResolvedValue({ ...flow, intent, userId: "member", sessionId: "original" });
      mocks.current.mockResolvedValue({ user: { id: "member" }, session: { id: "original" } });
      mocks.verify.mockRejectedValue(new Error("Invalid token claims or signature"));
      expect(error(await callback(request()))).toBe("callback_failed");
      expect(mocks.resolve).not.toHaveBeenCalled();
      expect(mocks.link).not.toHaveBeenCalled();
      expect(mocks.complete).not.toHaveBeenCalled();
      expect(mocks.attest).not.toHaveBeenCalled();
    },
  );
  it("cannot link after the initiating session is replaced", async () => {
    mocks.flow.mockResolvedValue({
      ...flow,
      intent: "link",
      userId: "member",
      sessionId: "original",
    });
    mocks.current.mockResolvedValue({ user: { id: "member" }, session: { id: "replacement" } });
    expect(error(await callback(request()))).toBe("link_session_expired");
    expect(mocks.link).not.toHaveBeenCalled();
  });
  it("links only the original authenticated user and does not create a new session", async () => {
    mocks.flow.mockResolvedValue({
      ...flow,
      intent: "link",
      userId: "member",
      sessionId: "original",
    });
    mocks.current.mockResolvedValue({ user: { id: "member" }, session: { id: "original" } });
    const attestation = new Response(null);
    attestation.headers.append("set-cookie", "better-auth.session_token=signed; Path=/; HttpOnly");
    attestation.headers.append("set-cookie", "better-auth.session_data=updated; Path=/; HttpOnly");
    mocks.attest.mockResolvedValue(attestation);
    const response = await callback(request());
    expect(mocks.link).toHaveBeenCalledWith(
      {
        organizationId: "org-a",
        issuer: flow.issuer,
        clientId: "client",
        discoveryUrl: flow.discoveryUrl,
      },
      claims,
      "member",
    );
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.current).toHaveBeenCalledWith({
      action: "authentication",
      disableCookieCache: true,
    });
    expect(mocks.attest).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          userId: "member",
          sessionId: "original",
          organizationId: "org-a",
          clientId: flow.clientId,
          discoveryUrl: flow.discoveryUrl,
        }),
        asResponse: true,
      }),
    );
    expect(response.headers.getSetCookie()).toContain(
      "better-auth.session_token=signed; Path=/; HttpOnly",
    );
    expect(response.headers.getSetCookie()).toContain(
      "better-auth.session_data=updated; Path=/; HttpOnly",
    );
    expect(new URL(response.headers.get("location")!).searchParams.get("sso")).toBe("linked");
    expect(mocks.databaseWrite).not.toHaveBeenCalled();
  });
  it("does not report successful enrollment or forward cookies if attestation rejects the session", async () => {
    mocks.flow.mockResolvedValue({
      ...flow,
      intent: "link",
      userId: "member",
      sessionId: "original",
    });
    mocks.current.mockResolvedValue({ user: { id: "member" }, session: { id: "original" } });
    mocks.attest.mockResolvedValue(
      new Response(null, {
        status: 401,
        headers: { "set-cookie": "should-not-be-forwarded=value" },
      }),
    );
    const response = await callback(request());
    expect(error(response)).toBe("link_session_expired");
    expect(
      response.headers.getSetCookie().some((cookie) => cookie.includes("should-not-be-forwarded")),
    ).toBe(false);
    expect(mocks.complete).not.toHaveBeenCalled();
  });
  it("denies cross-origin linking requests", async () => {
    const response = await startLink(
      new NextRequest("http://localhost:3000/api/auth/sso/initiate", {
        method: "POST",
        headers: { origin: "https://attacker.example" },
      }),
    );
    expect(response.status).toBe(403);
    expect(mocks.current).not.toHaveBeenCalled();
  });
  it("requires a recent session to start linking", async () => {
    mocks.current.mockResolvedValue({
      user: { id: "member", emailVerified: true },
      session: { id: "s", createdAt: new Date(Date.now() - 301_000) },
    });
    const response = await startLink(
      new NextRequest("http://localhost:3000/api/auth/sso/initiate", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      }),
    );
    expect(error(response)).toBe("recent_sign_in_required");
    expect(mocks.sign).not.toHaveBeenCalled();
  });
  it("binds a fresh linking flow to the active organization and uses a GET redirect", async () => {
    mocks.current.mockResolvedValue({
      user: { id: "member", emailVerified: true },
      session: { id: "s", createdAt: new Date() },
    });
    const response = await startLink(
      new NextRequest("http://localhost:3000/api/auth/sso/initiate?org=foreign", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      }),
    );
    expect(response.status).toBe(303);
    expect(mocks.context).toHaveBeenCalledWith("agency");
    expect(mocks.sign).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "link",
        userId: "member",
        sessionId: "s",
        organizationId: "org-a",
      }),
    );
  });
  it("ordinary GET initiation cannot request account linking", async () => {
    await initiate(
      new NextRequest("http://localhost:3000/api/auth/sso/initiate?org=agency&intent=link"),
    );
    expect(mocks.sign).toHaveBeenCalledWith(expect.objectContaining({ intent: "login" }));
    expect(mocks.current).not.toHaveBeenCalled();
  });
});
