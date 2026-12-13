// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter, type MemoryDB } from "better-auth/adapters/memory";
import { serializeSignedCookie } from "better-call";
import { ssoSessionPlugin } from "@/server/auth/sso-session-plugin";
import {
  assertOrganizationSso,
  getSsoPolicyKey,
  SsoRequiredError,
} from "@/server/security/sso-policy";
const signInBody = {
  userId: "linked-user",
  organizationId: "org-a",
  clientId: "client-a",
  discoveryUrl: "https://idp.example/discovery",
};

function fixture(secure = false, cache = false, denyCreation = false) {
  const baseURL = secure ? "https://app.example.com" : "http://localhost:3000";
  const database: MemoryDB = {
    user: [
      {
        id: "linked-user",
        name: "Ada",
        email: "ada@example.com",
        emailVerified: true,
        twoFactorEnabled: false,
        isSuspended: false,
        isPlatformAdmin: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    session: [],
    account: [],
    verification: [],
  };
  const created = vi.fn();
  const auth = betterAuth({
    baseURL,
    secret: "unit-test-only-secret-for-better-auth-sso-session-tests",
    database: memoryAdapter(database),
    emailAndPassword: { enabled: true },
    plugins: [ssoSessionPlugin()],
    session: { expiresIn: 3600, cookieCache: { enabled: cache, maxAge: 300 } },
    advanced: {
      useSecureCookies: secure,
      defaultCookieAttributes: { secure, httpOnly: true, sameSite: "lax" },
    },
    user: {
      additionalFields: {
        twoFactorEnabled: { type: "boolean", defaultValue: false, input: false },
        isSuspended: { type: "boolean", defaultValue: false, input: false },
        isPlatformAdmin: { type: "boolean", defaultValue: false, input: false },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async () => (denyCreation ? false : undefined),
          after: async () => {
            created();
          },
        },
      },
    },
  });
  return { auth, database, baseURL, created };
}
function browserCookies(response: Response) {
  // Browsers keep the last Set-Cookie for a name. An authoritative read can refresh
  // the cache before the attestation writes its updated value in the same response.
  const cookies = new Map<string, string>();
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(";")[0];
    cookies.set(pair.slice(0, pair.indexOf("=")), pair);
  }
  return [...cookies.values()].join("; ");
}

describe("SSO session completion through the real Better Auth runtime", () => {
  it.each([false, true])(
    "creates a signed, readable session with secure cookies=%s",
    async (secure) => {
      const { auth, database, created } = fixture(secure);
      const response = await auth.api.completeSsoSignIn({
        body: signInBody,
        asResponse: true,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(created).toHaveBeenCalledOnce();
      expect(database.session).toHaveLength(1);
      const expectedName = secure
        ? "__Secure-better-auth.session_token"
        : "better-auth.session_token";
      const cookie = response.headers
        .getSetCookie()
        .find((value) => value.startsWith(`${expectedName}=`))!;
      expect(cookie).toBeDefined();
      expect(cookie.toLowerCase()).toContain("httponly");
      expect(cookie.toLowerCase()).toContain("samesite=lax");
      expect(cookie.toLowerCase()).toContain("max-age=3600");
      expect(cookie.toLowerCase().includes("; secure")).toBe(secure);
      expect(decodeURIComponent(cookie.split(";")[0].slice(expectedName.length + 1))).not.toBe(
        database.session[0].token,
      );
      const session = await auth.api.getSession({
        headers: new Headers({ cookie: browserCookies(response) }),
      });
      expect(session?.user.id).toBe("linked-user");
      expect(session?.session.ssoOrganizationId).toBe(signInBody.organizationId);
      expect(session?.session.ssoProviderKey).toBe(getSsoPolicyKey(signInBody));
      const lifetime = new Date(database.session[0].expiresAt).getTime() - Date.now();
      expect(lifetime).toBeGreaterThan(3500_000);
      expect(lifetime).toBeLessThanOrEqual(3600_000);
    },
  );

  it("emits cache cookies through the configured Better Auth pipeline", async () => {
    const { auth } = fixture(true, true);
    const response = await auth.api.completeSsoSignIn({
      body: signInBody,
      asResponse: true,
    });
    const cookies = response.headers.getSetCookie();
    expect(cookies.some((cookie) => cookie.startsWith("__Secure-better-auth.session_token="))).toBe(
      true,
    );
    expect(cookies.some((cookie) => cookie.startsWith("__Secure-better-auth.session_data="))).toBe(
      true,
    );
    expect(
      (await auth.api.getSession({ headers: new Headers({ cookie: browserCookies(response) }) }))
        ?.user.id,
    ).toBe("linked-user");
  });

  it("rejects raw or tampered session tokens", async () => {
    const { auth, database } = fixture();
    const response = await auth.api.completeSsoSignIn({
      body: signInBody,
      asResponse: true,
    });
    const raw = `better-auth.session_token=${database.session[0].token}`;
    expect(await auth.api.getSession({ headers: new Headers({ cookie: raw }) })).toBeNull();
    const signed = browserCookies(response);
    const value = signed.slice(signed.indexOf("=") + 1);
    const tamperedValue = `${value.startsWith("x") ? "y" : "x"}${value.slice(1)}`;
    expect(tamperedValue).not.toBe(value);
    const tampered = `better-auth.session_token=${tamperedValue}`;
    expect(await auth.api.getSession({ headers: new Headers({ cookie: tampered }) })).toBeNull();
  });

  it("supports normal sign-out and rejects the deleted session", async () => {
    const { auth, database, baseURL } = fixture();
    const response = await auth.api.completeSsoSignIn({
      body: signInBody,
      asResponse: true,
    });
    const headers = new Headers({ cookie: browserCookies(response), origin: baseURL });
    await auth.api.signOut({ headers });
    expect(database.session).toHaveLength(0);
    expect(await auth.api.getSession({ headers })).toBeNull();
  });

  it("normal session revocation invalidates an SSO-created session", async () => {
    const { auth } = fixture();
    const response = await auth.api.completeSsoSignIn({
      body: signInBody,
      asResponse: true,
    });
    const headers = new Headers({ cookie: browserCookies(response) });
    const context = await auth.$context;
    const session = await auth.api.getSession({ headers });
    await context.internalAdapter.deleteSession(session!.session.token);
    expect(await auth.api.getSession({ headers })).toBeNull();
  });

  it.each(["missing", "unverified", "suspended", "platform-admin", "mfa"])(
    "does not create a session for %s accounts",
    async (reason) => {
      const { auth, database } = fixture();
      if (reason === "missing") database.user.length = 0;
      if (reason === "unverified") database.user[0].emailVerified = false;
      if (reason === "suspended") database.user[0].isSuspended = true;
      if (reason === "platform-admin") database.user[0].isPlatformAdmin = true;
      if (reason === "mfa") database.user[0].twoFactorEnabled = true;
      const response = await auth.api.completeSsoSignIn({
        body: signInBody,
        asResponse: true,
      });
      expect(response.ok).toBe(false);
      expect(response.headers.getSetCookie()).toHaveLength(0);
      expect(database.session).toHaveLength(0);
      if (reason === "mfa") expect((await response.json()).code).toBe("SSO_MFA_REQUIRED");
    },
  );

  it("is not registered as a public HTTP login endpoint", async () => {
    const { auth, database, baseURL } = fixture();
    for (const endpoint of Object.values(ssoSessionPlugin().endpoints)) {
      expect(endpoint.path).toBeUndefined();
      expect("metadata" in endpoint.options ? endpoint.options.metadata : undefined).toMatchObject({
        SERVER_ONLY: true,
      });
    }
    for (const path of [
      "/complete-sso-sign-in",
      "/completeSsoSignIn",
      "/attest-sso-session",
      "/attestSsoSession",
    ]) {
      const response = await auth.handler(
        new Request(`${baseURL}/api/auth${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: baseURL },
          body: JSON.stringify({ userId: "linked-user" }),
        }),
      );
      expect(response.status).toBe(404);
    }
    expect(database.session).toHaveLength(0);
  });
  it("honors session creation hooks that deny a session", async () => {
    const { auth, database, created } = fixture(false, false, true);
    const response = await auth.api.completeSsoSignIn({
      body: signInBody,
      asResponse: true,
    });
    expect(response.ok).toBe(false);
    expect(response.headers.getSetCookie()).toHaveLength(0);
    expect(database.session).toHaveLength(0);
    expect(created).not.toHaveBeenCalled();
  });

  it("honors a signed don't-remember-me cookie", async () => {
    const { auth, database } = fixture();
    const context = await auth.$context;
    const preference = await serializeSignedCookie(
      context.authCookies.dontRememberToken.name,
      "true",
      context.secret,
    );
    const response = await auth.api.completeSsoSignIn({
      body: signInBody,
      headers: new Headers({ cookie: preference.split(";")[0] }),
      asResponse: true,
    });
    const tokenCookie = response.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith(`${context.authCookies.sessionToken.name}=`))!;
    expect(tokenCookie).toBeDefined();
    expect(tokenCookie.toLowerCase()).not.toContain("max-age");
    const lifetime = new Date(database.session[0].expiresAt).getTime() - Date.now();
    expect(lifetime).toBeGreaterThan(86_300_000);
    expect(lifetime).toBeLessThanOrEqual(86_400_000);
  });

  it("does not accept SSO provenance submitted through ordinary signup", async () => {
    const { auth, database } = fixture();
    const body = {
      email: "new@example.com",
      name: "New member",
      password: "LongPassword123!",
      ssoOrganizationId: "org-a",
      ssoProviderKey: getSsoPolicyKey(signInBody),
    };
    const response = await auth.api.signUpEmail({ body, asResponse: true });
    expect(response.ok).toBe(true);
    const current = await auth.api.getSession({
      headers: new Headers({ cookie: browserCookies(response) }),
    });
    expect(current).not.toBeNull();
    expect(database.session[0].ssoOrganizationId).toBeUndefined();
    expect(database.session[0].ssoProviderKey).toBeUndefined();
    expect(() =>
      assertOrganizationSso(
        {
          organizationId: "org-a",
          organizationSlug: "agency",
          ssoConfig: { ...signInBody, enabled: true },
        },
        current!.user.id,
        current,
      ),
    ).toThrow(SsoRequiredError);
  });

  it("attests the original authenticated session without creating a new session or bypassing MFA", async () => {
    const { auth, database } = fixture(true, true);
    const first = await auth.api.completeSsoSignIn({ body: signInBody, asResponse: true });
    const headers = new Headers({ cookie: browserCookies(first) });
    const context = await auth.$context;
    const original = database.session[0];
    await context.internalAdapter.updateSession(original.token, {
      ssoOrganizationId: null,
      ssoProviderKey: null,
    });
    database.user[0].twoFactorEnabled = true; // Existing authenticated session; no new sign-in is issued.
    const response = await auth.api.attestSsoSession({
      body: { ...signInBody, sessionId: original.id },
      headers,
      asResponse: true,
    });
    expect(response.ok).toBe(true);
    expect(database.session).toHaveLength(1);
    expect(database.session[0].id).toBe(original.id);
    const current = await auth.api.getSession({
      headers: new Headers({ cookie: browserCookies(response) }),
    });
    expect(current?.session.ssoProviderKey).toBe(getSsoPolicyKey(signInBody));
    expect(current?.session.ssoOrganizationId).toBe("org-a");
  });

  it.each(["no-cookie", "other-user", "other-session", "revoked"])(
    "rejects unauthorized attestation: %s",
    async (reason) => {
      const { auth, database } = fixture(false, true);
      const first = await auth.api.completeSsoSignIn({ body: signInBody, asResponse: true });
      const original = database.session[0];
      const headers = new Headers(reason === "no-cookie" ? {} : { cookie: browserCookies(first) });
      if (reason === "revoked")
        await (await auth.$context).internalAdapter.deleteSession(original.token);
      const response = await auth.api.attestSsoSession({
        body: {
          ...signInBody,
          userId: reason === "other-user" ? "other" : signInBody.userId,
          sessionId: reason === "other-session" ? "other" : original.id,
        },
        headers,
        asResponse: true,
      });
      expect(response.ok).toBe(false);
      expect(
        response.headers
          .getSetCookie()
          .some((cookie) => cookie.includes("session_token=") && !cookie.includes("Max-Age=0")),
      ).toBe(false);
    },
  );

  it("scopes an attestation to one workspace rather than granting SSO access to all memberships", async () => {
    const { auth, database } = fixture();
    const first = await auth.api.completeSsoSignIn({ body: signInBody, asResponse: true });
    const response = await auth.api.attestSsoSession({
      body: { ...signInBody, organizationId: "org-b", sessionId: database.session[0].id },
      headers: new Headers({ cookie: browserCookies(first) }),
      asResponse: true,
    });
    expect(response.ok).toBe(true);
    const current = await auth.api.getSession({
      headers: new Headers({ cookie: browserCookies(response) }),
    });
    const a = {
      organizationId: "org-a",
      organizationSlug: "agency",
      ssoConfig: { ...signInBody, enabled: true },
    };
    expect(() => assertOrganizationSso(a, "linked-user", current)).toThrow(SsoRequiredError);
    expect(() =>
      assertOrganizationSso({ ...a, organizationId: "org-b" }, "linked-user", current),
    ).not.toThrow();
  });
});
