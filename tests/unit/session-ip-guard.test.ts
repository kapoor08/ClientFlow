// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter, type MemoryDB } from "better-auth/adapters/memory";
import { hashPassword } from "better-auth/crypto";
import { emailOTP, twoFactor } from "better-auth/plugins";
import { createSessionIpGuard, type SignInWorkspace } from "@/server/auth/session-ip-guard";
import { ssoSessionPlugin } from "@/server/auth/sso-session-plugin";
import { desktopExchangePlugin } from "@/server/auth/desktop-exchange-plugin";
vi.mock("@/server/auth/desktop-exchange-store", () => ({
  consumeExchangeToken: async () => ({ userId: "member", nonce: "b".repeat(32) }),
}));

const allowed = {
  organizationId: "allowed-org",
  ipAllowlist: ["203.0.113.0/24"],
  isPlatformAdmin: false,
};
const blocked = {
  organizationId: "blocked-org",
  ipAllowlist: ["192.0.2.0/24"],
  isPlatformAdmin: false,
};
const baseURL = "http://localhost:3000";
const password = "test-password-123";

function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

async function fixture(workspaces: SignInWorkspace[] = [allowed], mfa = false) {
  const database: MemoryDB = {
    user: [
      {
        id: "member",
        email: "member@example.com",
        name: "Member",
        emailVerified: true,
        isSuspended: false,
        isPlatformAdmin: false,
        twoFactorEnabled: mfa,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    account: [
      {
        id: "credentials",
        accountId: "member",
        userId: "member",
        providerId: "credential",
        password: await hashPassword(password),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    session: [],
    verification: [],
    twoFactor: [],
  };
  const load = vi.fn().mockResolvedValue(workspaces);
  let otp = "";
  const auth = betterAuth({
    baseURL,
    secret: "test-only-secret-for-server-session-ip-policy-tests",
    database: memoryAdapter(database),
    emailAndPassword: { enabled: true },
    databaseHooks: { session: { create: { before: createSessionIpGuard(load) } } },
    socialProviders: {
      google: {
        clientId: "test-google-client",
        clientSecret: "test-google-secret",
        verifyIdToken: async () => true,
        getUserInfo: async () => ({
          user: {
            name: "Member",
            email: "member@example.com",
            emailVerified: true,
          },
          data: {
            sub: "google-member",
            name: "Member",
            email: "member@example.com",
            email_verified: true,
            aud: "test-google-client",
            azp: "test-google-client",
            exp: 9999999999,
            iat: 1,
            iss: "https://accounts.google.com",
            jti: "test",
            nbf: 1,
            hd: "",
            locale: "en",
            picture: "",
            family_name: "Member",
            given_name: "Test",
          },
        }),
      },
    },
    user: {
      additionalFields: {
        isPlatformAdmin: { type: "boolean", defaultValue: false, input: false },
        isSuspended: { type: "boolean", defaultValue: false, input: false },
      },
    },
    plugins: [
      twoFactor({
        otpOptions: {
          sendOTP: async (data) => {
            otp = data.otp;
          },
        },
      }),
      emailOTP({
        sendVerificationOTP: async (data) => {
          otp = data.otp;
        },
      }),
      ssoSessionPlugin(),
      desktopExchangePlugin(),
    ],
  });
  function request(path: string, body: unknown, cookie = "", ip: string | null = "203.0.113.8") {
    return auth.handler(
      new Request(`${baseURL}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: baseURL,
          cookie,
          ...(ip ? { "x-forwarded-for": ip } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
  }
  const login = (cookie = "", ip: string | null = "203.0.113.8", pwd = password) =>
    request("/sign-in/email", { email: "member@example.com", password: pwd }, cookie, ip);
  return { auth, database, load, login, request, otp: () => otp };
}

describe("IP policy before session creation through Better Auth", () => {
  it("issues a session and workspace cookie for an allowed IP", async () => {
    const f = await fixture();
    const response = await f.login();
    expect(response.status).toBe(200);
    expect(f.database.session).toHaveLength(1);
    expect(cookies(response)).toContain("active_org_id=allowed-org");
    expect(cookies(response)).toContain("better-auth.session_token=");
    expect(f.load).toHaveBeenCalledWith("member");
  });

  it.each(["198.51.100.9", null])(
    "denies blocked or missing IP %s without creating a session",
    async (ip) => {
      const f = await fixture();
      const response = await f.login("", ip);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "IP_NOT_ALLOWED" });
      expect(f.database.session).toHaveLength(0);
      expect(cookies(response)).not.toContain("better-auth.session_token=");
    },
  );

  it("never looks up workspace policy for invalid credentials", async () => {
    const f = await fixture();
    expect((await f.login("", "198.51.100.9", "wrong-password")).status).toBe(401);
    expect(f.load).not.toHaveBeenCalled();
  });

  it("selects an accessible workspace when the remembered workspace is blocked", async () => {
    const f = await fixture([blocked, allowed]);
    const response = await f.login("active_org_id=blocked-org");
    expect(response.status).toBe(200);
    expect(cookies(response)).toContain("active_org_id=allowed-org");
  });

  it("preserves an accessible remembered workspace and ignores stale cookies", async () => {
    const other = { ...allowed, organizationId: "other-org" };
    const f = await fixture([allowed, other]);
    const response = await f.login("active_org_id=other-org");
    expect(response.status).toBe(200);
    expect(cookies(response)).not.toContain("active_org_id=allowed-org");
    const stale = await f.login("active_org_id=non-member-org");
    expect(cookies(stale)).toContain("active_org_id=allowed-org");
  });

  it.each([
    { name: "onboarding", rows: [] },
    { name: "unrestricted workspaces", rows: [{ ...allowed, ipAllowlist: null }] },
    { name: "platform administrators", rows: [{ ...blocked, isPlatformAdmin: true }] },
  ])("supports $name", async ({ rows }) => {
    const f = await fixture(rows);
    expect((await f.login("", null)).status).toBe(200);
  });

  it.each(["203.0.113.8", "198.51.100.9"])(
    "enforces policy for verified Google identities from %s",
    async (ip) => {
      const f = await fixture();
      f.database.account.push({
        id: "google-account",
        accountId: "google-member",
        userId: "member",
        providerId: "google",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const response = await f.request(
        "/sign-in/social",
        { provider: "google", idToken: { token: "verified-by-test-provider" } },
        "",
        ip,
      );
      expect(response.status).toBe(ip === "203.0.113.8" ? 200 : 403);
      expect(f.database.session).toHaveLength(ip === "203.0.113.8" ? 1 : 0);
    },
  );

  it.each(["203.0.113.8", "198.51.100.9"])(
    "enforces policy during desktop token redemption from %s",
    async (ip) => {
      const f = await fixture();
      const response = await f.request(
        "/sign-in/desktop-exchange",
        { token: "a".repeat(64), nonce: "b".repeat(32) },
        "",
        ip,
      );
      expect(response.status).toBe(ip === "203.0.113.8" ? 200 : 403);
      expect(f.database.session).toHaveLength(ip === "203.0.113.8" ? 1 : 0);
    },
  );

  it("fails closed with 503 when workspace policy cannot be loaded", async () => {
    const f = await fixture();
    f.load.mockRejectedValue(new Error("database unavailable"));
    const response = await f.login();
    expect(response.status).toBe(503);
    expect(f.database.session).toHaveLength(0);
  });

  it("enforces policy for email OTP sign-in", async () => {
    const f = await fixture();
    expect(
      (
        await f.request("/email-otp/send-verification-otp", {
          email: "member@example.com",
          type: "sign-in",
        })
      ).status,
    ).toBe(200);
    const response = await f.request(
      "/sign-in/email-otp",
      { email: "member@example.com", otp: f.otp() },
      "",
      "198.51.100.9",
    );
    expect(response.status).toBe(403);
    expect(f.database.session).toHaveLength(0);
  });

  it("rechecks the IP at MFA completion if the network changes", async () => {
    const f = await fixture([allowed], true);
    const first = await f.login();
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ twoFactorRedirect: true });
    expect(f.database.session).toHaveLength(0);
    const cookie = cookies(first);
    expect((await f.request("/two-factor/send-otp", {}, cookie)).status).toBe(200);
    expect(f.otp()).toHaveLength(6);
    const response = await f.request(
      "/two-factor/verify-otp",
      { code: f.otp() },
      cookie,
      "198.51.100.9",
    );
    expect(response.status).toBe(403);
    expect(f.database.session).toHaveLength(0);
  });

  it("never substitutes another workspace for a scoped SSO session", async () => {
    const f = await fixture([blocked, allowed]);
    const response = await f.auth.api.completeSsoSignIn({
      body: {
        userId: "member",
        organizationId: "blocked-org",
        clientId: "client",
        discoveryUrl: "https://idp.example/discovery",
      },
      headers: new Headers({ "x-forwarded-for": "203.0.113.8" }),
      asResponse: true,
    });
    expect(response.status).toBe(403);
    expect(f.database.session).toHaveLength(0);
  });
});
