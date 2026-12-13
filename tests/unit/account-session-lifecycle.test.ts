// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { betterAuth } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { memoryAdapter, type MemoryDB } from "better-auth/adapters/memory";
import { hashPassword } from "better-auth/crypto";
import { emailOTP, twoFactor } from "better-auth/plugins";
import { readFileSync } from "node:fs";
import {
  createAccountRequestGuard,
  createSessionCreationGuard,
} from "@/server/auth/session-creation-guard";
import { isAccountEligible, type AccountLifecycle } from "@/server/auth/account-eligibility";
import { desktopExchangePlugin } from "@/server/auth/desktop-exchange-plugin";
import { ssoSessionPlugin } from "@/server/auth/sso-session-plugin";
vi.mock("@/server/auth/desktop-exchange-store", () => ({
  consumeExchangeToken: async () => ({ userId: "member", nonce: "b".repeat(32) }),
}));
const baseURL = "http://localhost:3000",
  password = "test-password-123";
const ssoBody = {
  userId: "member",
  organizationId: "org",
  clientId: "client",
  discoveryUrl: "https://idp.example/discovery",
};
function cookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}
async function fixture(mfa = false, cache = true) {
  const database: MemoryDB = {
    user: [
      {
        id: "member",
        name: "Member",
        email: "member@example.com",
        emailVerified: true,
        isSuspended: false,
        deletedAt: null,
        deletionScheduledAt: null,
        isPlatformAdmin: false,
        twoFactorEnabled: mfa,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    account: [
      {
        id: "credential",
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
  const load = vi.fn(async (id: string): Promise<AccountLifecycle | null> => {
    const row = database.user.find((entry) => entry.id === id);
    return row
      ? {
          isSuspended: row.isSuspended as boolean,
          deletedAt: row.deletedAt as Date | null,
          deletionScheduledAt: row.deletionScheduledAt as Date | null,
        }
      : null;
  });
  const ip = vi.fn(async () => {});
  const requestGuard = createAccountRequestGuard(load);
  let otp = "";
  const auth = betterAuth({
    baseURL,
    secret: "test-only-account-lifecycle-authentication-secret",
    database: memoryAdapter(database),
    emailAndPassword: { enabled: true },
    session: { cookieCache: { enabled: cache, maxAge: 300 } },
    user: {
      additionalFields: {
        isSuspended: { type: "boolean", defaultValue: false, input: false },
        isPlatformAdmin: { type: "boolean", defaultValue: false, input: false },
      },
    },
    databaseHooks: { session: { create: { before: createSessionCreationGuard(load, ip) } } },
    hooks: { before: createAuthMiddleware(requestGuard) },
    socialProviders: {
      google: {
        clientId: "test-google",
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
            aud: "test-google",
            azp: "test-google",
            exp: 9999999999,
            iat: 1,
            iss: "https://accounts.google.com",
            picture: "",
            family_name: "Member",
            given_name: "Test",
          },
        }),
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
  const request = (path: string, body?: unknown, cookie = "") =>
    auth.handler(
      new Request(`${baseURL}/api/auth${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", origin: baseURL, cookie },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  const login = (cookie = "", pwd = password) =>
    request("/sign-in/email", { email: "member@example.com", password: pwd }, cookie);
  return { auth, database, load, ip, request, login, otp: () => otp };
}
const denied = [
  {
    name: "suspended",
    change: (row: Record<string, unknown>) => {
      row.isSuspended = true;
    },
  },
  {
    name: "deleted with a cleared suspension flag",
    change: (row: Record<string, unknown>) => {
      row.deletedAt = new Date();
    },
  },
  {
    name: "elapsed deletion deadline",
    change: (row: Record<string, unknown>) => {
      row.deletionScheduledAt = new Date(Date.now() - 1000);
    },
  },
];
describe("account eligibility through the real Better Auth runtime", () => {
  it.each(denied)(
    "denies $name across password, social, email OTP, SSO and desktop creation",
    async ({ change }) => {
      const f = await fixture();
      change(f.database.user[0]);
      const responses = [
        await f.login(),
        await f.request("/sign-in/social", {
          provider: "google",
          idToken: { token: "verified-test-provider-token" },
        }),
      ];
      await f.request("/email-otp/send-verification-otp", {
        email: "member@example.com",
        type: "sign-in",
      });
      responses.push(
        await f.request("/sign-in/email-otp", { email: "member@example.com", otp: f.otp() }),
      );
      responses.push(await f.auth.api.completeSsoSignIn({ body: ssoBody, asResponse: true }));
      responses.push(
        await f.request("/sign-in/desktop-exchange", {
          token: "a".repeat(64),
          nonce: "b".repeat(32),
        }),
      );
      for (const response of responses) {
        expect(response.status).toBeGreaterThanOrEqual(400);
        expect(response.status).toBeLessThan(500);
        expect(cookies(response)).not.toMatch(/better-auth.session_token=[^;]/);
      }
      expect(f.database.session).toHaveLength(0);
      expect(f.ip).not.toHaveBeenCalled();
    },
  );
  it.each(denied)(
    "denies $name at MFA completion after a successful first factor",
    async ({ change }) => {
      const f = await fixture(true);
      const first = await f.login();
      expect(await first.json()).toMatchObject({ twoFactorRedirect: true });
      const cookie = cookies(first);
      expect((await f.request("/two-factor/send-otp", {}, cookie)).status).toBe(200);
      change(f.database.user[0]);
      const response = await f.request("/two-factor/verify-otp", { code: f.otp() }, cookie);
      expect(response.status).toBe(403);
      expect(f.database.session).toHaveLength(0);
    },
  );
  it.each(denied)(
    "rejects $name on native get-session and revokes every existing device, despite cookie caching",
    async ({ change }) => {
      const f = await fixture();
      const first = await f.login(),
        second = await f.login();
      expect(f.database.session).toHaveLength(2);
      change(f.database.user[0]);
      const response = await f.request("/get-session", undefined, cookies(first));
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "ACCOUNT_UNAVAILABLE" });
      expect(f.database.session).toHaveLength(0);
      f.database.user[0].isSuspended = false;
      f.database.user[0].deletedAt = null;
      f.database.user[0].deletionScheduledAt = null;
      expect(await (await f.request("/get-session", undefined, cookies(second))).json()).toBeNull();
    },
  );
  it("blocks native account mutation and SSO attestation with a suspended session", async () => {
    const f = await fixture();
    const first = await f.login();
    const current = f.database.session[0];
    f.database.user[0].isSuspended = true;
    expect((await f.request("/update-user", { name: "Changed" }, cookies(first))).status).toBe(403);
    expect(f.database.user[0].name).toBe("Member");
    expect(
      (
        await f.auth.api.attestSsoSession({
          body: { ...ssoBody, sessionId: current.id as string },
          headers: new Headers({ cookie: cookies(first) }),
          asResponse: true,
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
  });
  it("leaves sign-out available for an unavailable account", async () => {
    const f = await fixture();
    const first = await f.login();
    f.database.user[0].isSuspended = true;
    f.load.mockRejectedValue(new Error("account storage unavailable"));
    expect((await f.request("/sign-out", {}, cookies(first))).status).toBe(200);
    expect(f.database.session).toHaveLength(0);
  });
  it("revokes only the unavailable account's sessions", async () => {
    const f = await fixture();
    const first = await f.login();
    f.database.user.push({ ...f.database.user[0], id: "other", email: "other@example.com" });
    f.database.session.push({
      ...f.database.session[0],
      id: "other-session",
      token: "other-token",
      userId: "other",
    });
    f.database.user[0].isSuspended = true;
    expect((await f.request("/get-session", undefined, cookies(first))).status).toBe(403);
    expect(f.database.session.map((row) => row.userId)).toEqual(["other"]);
  });
  it("fails closed when unavailable-account session revocation fails", async () => {
    const f = await fixture();
    f.database.user[0].isSuspended = true;
    const context = await f.auth.$context;
    vi.spyOn(context.internalAdapter, "deleteUserSessions").mockRejectedValue(
      new Error("storage unavailable"),
    );
    const response = await f.login();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_ACCESS_UNAVAILABLE" });
    expect(f.database.session).toHaveLength(0);
  });
  it("cannot restore a revoked cached session with a client-supplied cookie-cache query flag", async () => {
    const f = await fixture();
    const first = await f.login();
    f.database.session.splice(0);
    const response = await f.request(
      "/get-session?disableCookieCache=false",
      undefined,
      cookies(first),
    );
    expect(await response.json()).toBeNull();
  });
  it("permits fresh sign-in and native account access during the future deletion grace period", async () => {
    const f = await fixture();
    f.database.user[0].deletionScheduledAt = new Date(Date.now() + 86_400_000);
    const first = await f.login();
    expect(first.status).toBe(200);
    expect((await f.request("/get-session", undefined, cookies(first))).status).toBe(200);
  });
  it("fails closed on account storage failure before creating a session", async () => {
    const f = await fixture();
    f.load.mockRejectedValue(new Error("private database error"));
    const response = await f.login();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_ACCESS_UNAVAILABLE" });
    expect(f.database.session).toHaveLength(0);
  });
  it("does not look up account state for an unauthenticated wrong password", async () => {
    const f = await fixture();
    expect((await f.login("", "wrong-password")).status).toBe(401);
    expect(f.load).not.toHaveBeenCalled();
  });
  it("denies a disappeared account at the session-creation boundary", async () => {
    const f = await fixture();
    f.load.mockResolvedValue(null);
    expect((await f.login()).status).toBe(403);
    expect(f.database.session).toHaveLength(0);
  });
  it("registers both guards in the production Better Auth configuration", () => {
    const source = readFileSync("server/auth/auth.ts", "utf8");
    expect(source).toMatch(/before:\s*createSessionCreationGuard\(\)/);
    expect(source).toContain("await accountRequestGuard(ctx)");
    expect(source).toContain("return accountAccess");
  });
});
describe("deletion grace-period boundary", () => {
  it.each([null, -1, 0, 1, Number.NaN])("evaluates deadline offset %s", (offset) => {
    const now = Date.now();
    expect(
      isAccountEligible(
        {
          isSuspended: false,
          deletedAt: null,
          deletionScheduledAt: offset === null ? null : new Date(now + offset),
        },
        now,
      ),
    ).toBe(offset === null || offset > 0);
  });
});
