// @vitest-environment node
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { betterAuth } from "better-auth";
import { createAuthClient } from "better-auth/client";
import { createAuthMiddleware } from "better-auth/api";
import { memoryAdapter, type MemoryDB } from "better-auth/adapters/memory";
import { hashPassword } from "better-auth/crypto";
import { emailOTP, twoFactor } from "better-auth/plugins";
import {
  createMemorySignInFailureStore,
  createRedisSignInFailureStore,
  signInFailureKey,
  SIGN_IN_FAILURE_WINDOW_MS,
} from "@/server/auth/sign-in-failures";
import { createSignInProtection } from "@/server/auth/sign-in-protection";
import { RateLimitUnavailableError } from "@/server/rate-limit-resilience";
import { validatePassword } from "@/lib/password-policy";
const email = "member@example.com",
  password = "Correct-Password1!",
  baseURL = "http://localhost:3000";
let passwordHash: string;
beforeAll(async () => {
  passwordHash = await hashPassword(password);
});
afterEach(() => vi.restoreAllMocks());
function fixture(options: { challenge?: boolean; verified?: boolean; mfa?: boolean } = {}) {
  let clock = Date.now(),
    otp = "",
    resetUrl = "";
  const store = createMemorySignInFailureStore(() => clock);
  const challenge = vi.fn(async (token: string | null) => ({ ok: token === "pass" }));
  const protection = createSignInProtection({
    store,
    challengeConfigured: options.challenge ?? true,
    verifyChallenge: challenge,
  });
  const database: MemoryDB = {
    user: [
      {
        id: "member",
        name: "Member",
        email,
        emailVerified: options.verified ?? true,
        twoFactorEnabled: options.mfa ?? false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    account: [
      {
        id: "account",
        accountId: "member",
        userId: "member",
        providerId: "credential",
        password: passwordHash,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    session: [],
    verification: [],
    twoFactor: [],
  };
  const auth = betterAuth({
    baseURL,
    secret: "test-only-cf057-sign-in-protection-secret",
    database: memoryAdapter(database),
    rateLimit: { enabled: false },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: async (data) => {
        resetUrl = data.url;
      },
      onPasswordReset: async ({ user }) => protection.recover(user.email),
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/reset-password") {
          const error = validatePassword((ctx.body as { newPassword?: unknown }).newPassword);
          if (error) throw new Error(error);
        }
        await protection.before(ctx);
        // The production account guard returns a context update, exercising dispatch merging.
        return { context: { query: { ...ctx.query, disableCookieCache: true } } };
      }),
      after: protection.after,
    },
    plugins: [
      twoFactor(),
      emailOTP({
        sendVerificationOTP: async (data) => {
          otp = data.otp;
        },
      }),
    ],
    logger: { disabled: true },
  });
  const request = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    auth.handler(
      new Request(baseURL + "/api/auth" + path, {
        method: "POST",
        headers: { origin: baseURL, "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
  const login = (pwd = password, token?: string, address = email, ip = "203.0.113.1") =>
    request(
      "/sign-in/email",
      { email: address, password: pwd },
      { "x-real-ip": ip, ...(token ? { "x-turnstile-token": token } : {}) },
    );
  async function exhaust() {
    for (let i = 0; i < 5; i++) expect((await login("wrong")).status).toBe(401);
    expect((await store.read(email)).count).toBe(5);
  }
  return {
    auth,
    store,
    database,
    challenge,
    request,
    login,
    exhaust,
    tick: (ms: number) => {
      clock += ms;
    },
    otp: () => otp,
    resetUrl: () => resetUrl,
  };
}
describe("CF-057 Better Auth credential outcomes", () => {
  it("rejects oversized email identifiers rather than bypassing failure protection", async () => {
    const f = fixture();
    const read = vi.spyOn(f.store, "read");
    expect((await f.login(password, undefined, "x".repeat(321) + "@example.com")).status).toBe(400);
    expect(read).not.toHaveBeenCalled();
    expect(f.database.session).toHaveLength(0);
  });
  it("also records direct server API failures", async () => {
    const f = fixture();
    await expect(
      f.auth.api.signInEmail({ body: { email, password: "wrong" } }),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect((await f.store.read(email)).count).toBe(1);
  });
  it("accepts a challenge header through the actual Better Auth client SDK", async () => {
    const f = fixture();
    await f.exhaust();
    const client = createAuthClient({
      baseURL,
      fetchOptions: {
        customFetchImpl: async (input, init) => f.auth.handler(new Request(input, init)),
      },
    });
    const result = await client.signIn.email({
      email,
      password,
      fetchOptions: { headers: { "x-turnstile-token": "pass" } },
    });
    expect(result.error).toBeNull();
    expect(f.challenge).toHaveBeenCalledWith("pass");
    expect((await f.store.read(email)).count).toBe(0);
  });
  it("allows repeated successful sign-ins without consuming the failure allowance", async () => {
    const f = fixture();
    for (let i = 0; i < 8; i++) expect((await f.login()).status).toBe(200);
    expect((await f.store.read(email)).count).toBe(0);
    expect(f.challenge).not.toHaveBeenCalled();
    expect((await f.login("wrong")).status).toBe(401);
    expect((await f.store.read(email)).count).toBe(1);
  }, 15000);
  it("counts only invalid credentials and challenges subsequent distributed attempts", async () => {
    const f = fixture();
    for (let i = 0; i < 5; i++)
      expect((await f.login("wrong", undefined, email, `203.0.113.${i + 1}`)).status).toBe(401);
    const denied = await f.login(password, undefined, email, "198.51.100.1");
    expect(denied.status).toBe(429);
    expect(await denied.json()).toMatchObject({ code: "SIGN_IN_CHALLENGE_REQUIRED" });
    expect(denied.headers.get("retry-after")).toBe("900");
    expect(f.database.session).toHaveLength(0);
    expect((await f.store.read(email)).count).toBe(5);
  });
  it("permits verified challenge plus valid password and clears failures", async () => {
    const f = fixture();
    await f.exhaust();
    expect((await f.login(password, "invalid")).status).toBe(429);
    expect((await f.login(password, "pass")).status).toBe(200);
    expect((await f.store.read(email)).count).toBe(0);
    expect((await f.login()).status).toBe(200);
  });
  it("does not let a solved challenge authenticate a wrong password", async () => {
    const f = fixture();
    await f.exhaust();
    expect((await f.login("wrong", "pass")).status).toBe(401);
    expect((await f.store.read(email)).count).toBe(6);
    expect(f.database.session).toHaveLength(0);
    expect((await f.login()).status).toBe(429);
  });
  it("preserves MFA after a challenged password and does not count it as failure", async () => {
    const f = fixture({ mfa: true });
    await f.exhaust();
    const response = await f.login(password, "pass");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ twoFactorRedirect: true });
    expect((await f.store.read(email)).count).toBe(0);
    expect(f.database.session).toHaveLength(0);
  });
  it("offers email ownership recovery when a challenge is not configured", async () => {
    const f = fixture({ challenge: false });
    await f.exhaust();
    const blocked = await f.login(password, "pass");
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ code: "SIGN_IN_RECOVERY_REQUIRED" });
    expect(
      (await f.request("/email-otp/send-verification-otp", { email, type: "sign-in" })).status,
    ).toBe(200);
    const wrongOtp = f.otp() === "000000" ? "000001" : "000000";
    expect((await f.request("/sign-in/email-otp", { email, otp: wrongOtp })).status).not.toBe(200);
    expect((await f.store.read(email)).count).toBe(5);
    expect((await f.request("/sign-in/email-otp", { email, otp: f.otp() })).status).toBe(200);
    expect((await f.store.read(email)).count).toBe(0);
    expect((await f.login()).status).toBe(200);
  });
  it("clears failures only after a verified password reset", async () => {
    const f = fixture({ challenge: false });
    await f.exhaust();
    const newPassword = "Changed-Password2!";
    expect((await f.request("/reset-password", { token: "invalid", newPassword })).status).toBe(
      400,
    );
    expect((await f.store.read(email)).count).toBe(5);
    expect((await f.request("/request-password-reset", { email })).status).toBe(200);
    const token = new URL(f.resetUrl()).pathname.split("/").at(-1);
    expect((await f.request("/reset-password", { token, newPassword })).status).toBe(200);
    expect((await f.store.read(email)).count).toBe(0);
    expect((await f.login(newPassword)).status).toBe(200);
  });
  it("does not classify verification denial or malformed input as bad credentials", async () => {
    const f = fixture({ verified: false });
    expect((await f.login()).status).toBe(403);
    expect((await f.request("/sign-in/email", { email })).status).toBe(400);
    expect((await f.store.read(email)).count).toBe(0);
  });
  it("uses the same failure behavior for nonexistent accounts and email casing", async () => {
    const f = fixture();
    for (let i = 0; i < 5; i++)
      expect((await f.login("wrong", undefined, "UNKNOWN@example.com")).status).toBe(401);
    expect((await f.login("wrong", undefined, "unknown@example.com")).status).toBe(429);
    expect((await f.store.read(email)).count).toBe(0);
    expect((await f.login("wrong", undefined, "MEMBER@example.com")).status).toBe(401);
    expect((await f.store.read(email)).count).toBe(1);
  });
  it("records concurrent failures without losing increments or mixing request state", async () => {
    const f = fixture();
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, i) => f.login("wrong", undefined, email, `203.0.113.${i + 1}`)),
    );
    expect(responses.every((r) => r.status === 401)).toBe(true);
    expect((await f.store.read(email)).count).toBe(5);
    expect((await f.login()).status).toBe(429);
  });
  it("does not extend expiry when blocked requests repeat", async () => {
    const f = fixture();
    await f.exhaust();
    f.tick(60_000);
    const blocked = await f.login();
    expect(blocked.headers.get("retry-after")).toBe("840");
    f.tick(SIGN_IN_FAILURE_WINDOW_MS - 60_000);
    expect((await f.login()).status).toBe(200);
  });
  it("fails closed before credential evaluation if shared state cannot be read", async () => {
    const f = fixture();
    vi.spyOn(f.store, "read").mockRejectedValue(new RateLimitUnavailableError());
    const response = await f.login();
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("30");
    expect(f.database.session).toHaveLength(0);
  });
  it("returns a retryable failure if invalid-credential accounting fails", async () => {
    const f = fixture();
    vi.spyOn(f.store, "fail").mockRejectedValue(new Error("private-provider-detail"));
    const response = await f.login("wrong");
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private-provider-detail");
    expect(f.database.session).toHaveLength(0);
  });
  it("throws a retryable APIError for direct server calls when accounting fails", async () => {
    const f = fixture();
    vi.spyOn(f.store, "fail").mockRejectedValue(new Error("offline"));
    await expect(
      f.auth.api.signInEmail({ body: { email, password: "wrong" } }),
    ).rejects.toMatchObject({ statusCode: 503 });
    expect(f.database.session).toHaveLength(0);
  });
  it("keeps a successful session valid if recovery cleanup fails", async () => {
    const f = fixture();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(f.store, "clear").mockRejectedValue(new Error(email));
    expect((await f.login()).status).toBe(200);
    expect(f.database.session).toHaveLength(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(email);
  });
});
describe("failure store recovery and bounds", () => {
  it("holds a provider outage circuit for 30 seconds without extending it on blocked reads", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(0);
    const evaluate = vi.fn().mockRejectedValue(new Error("offline"));
    const store = createRedisSignInFailureStore(evaluate);
    await expect(store.read(email)).rejects.toBeInstanceOf(RateLimitUnavailableError);
    evaluate.mockResolvedValue([0, "generation", 1000]);
    clock.mockReturnValue(29999);
    await expect(store.read(email)).rejects.toBeInstanceOf(RateLimitUnavailableError);
    expect(evaluate).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(30000);
    expect((await store.read(email)).count).toBe(0);
    expect(evaluate).toHaveBeenCalledTimes(2);
  });
  it("ignores stale failures and stale successes after a recovery generation changes", async () => {
    const store = createMemorySignInFailureStore();
    const old = await store.read(email);
    await store.fail(email, old.generation);
    await store.clear(email, old.generation);
    await store.fail(email, old.generation);
    expect((await store.read(email)).count).toBe(0);
    const current = await store.read(email);
    await store.fail(email, current.generation);
    await store.clear(email, old.generation);
    expect((await store.read(email)).count).toBe(1);
  });
  it("bounds development state without evicting active failures", async () => {
    let clock = 0;
    const store = createMemorySignInFailureStore(() => clock, 1);
    await store.read(email);
    await expect(store.read("another@example.com")).rejects.toBeInstanceOf(
      RateLimitUnavailableError,
    );
    clock += SIGN_IN_FAILURE_WINDOW_MS;
    expect((await store.read("another@example.com")).count).toBe(0);
  });
  it("uses hashed canonical identifiers and rejects provider failures/malformed state", async () => {
    expect(signInFailureKey(" MEMBER@EXAMPLE.COM ")).toBe(signInFailureKey(email));
    const evaluate = vi.fn().mockResolvedValue([2, "generation", 5000]);
    const store = createRedisSignInFailureStore(evaluate);
    expect(await store.read(email)).toMatchObject({ count: 2, retryAfter: 5 });
    expect(JSON.stringify(evaluate.mock.calls)).not.toContain(email);
    for (const result of [null, [0, "", 10], [-1, "generation", 10], [0, "generation", -2]]) {
      evaluate.mockResolvedValue(result);
      await expect(createRedisSignInFailureStore(evaluate).read(email)).rejects.toBeInstanceOf(
        RateLimitUnavailableError,
      );
    }
    evaluate.mockRejectedValue(new Error("provider-secret"));
    await expect(store.read(email)).rejects.toBeInstanceOf(RateLimitUnavailableError);
  });
});
