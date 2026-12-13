// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  reset: vi.fn(),
  verify: vi.fn(),
  otp: vi.fn(),
  protectionBefore: vi.fn(),
  protectionAfter: vi.fn(),
  recover: vi.fn(),
}));
// Keep credential absence checks deterministic; a random hex UUID can coincidentally contain a six-digit OTP.
vi.mock("node:crypto", () => ({ randomUUID: () => "5d685b4b-cb53-4cae-becb-c977bdabefde" }));
vi.mock("better-auth", () => ({ betterAuth: (options: unknown) => options }));
vi.mock("better-auth/api", () => ({
  APIError: class extends Error {},
  createAuthMiddleware: (handler: unknown) => handler,
}));
vi.mock("better-auth/plugins", () => ({
  twoFactor: () => ({ id: "two-factor" }),
  emailOTP: (options: unknown) => ({ id: "email-otp", options }),
}));
vi.mock("better-auth/adapters/drizzle", () => ({ drizzleAdapter: vi.fn() }));
vi.mock("@/db/auth-schema", () => ({
  account: {},
  session: {},
  twoFactorTable: {},
  user: {},
  verification: {},
}));
vi.mock("@/server/db/client", () => ({ db: {} }));
vi.mock("@/server/organization-settings", () => ({ bootstrapWorkspaceForUser: vi.fn() }));
vi.mock("@/server/email/send", () => ({
  sendPasswordReset: mocks.reset,
  sendVerifyEmail: mocks.verify,
  sendSignInOtp: mocks.otp,
}));
vi.mock("@/server/auth/sign-in-failure-store", () => ({
  signInFailures: { read: vi.fn(), fail: vi.fn(), clear: vi.fn() },
}));
vi.mock("@/server/auth/sign-in-protection", () => ({
  createSignInProtection: () => ({
    before: mocks.protectionBefore,
    after: mocks.protectionAfter,
    recover: mocks.recover,
  }),
}));
vi.mock("@/server/auth/session-creation-guard", () => ({
  createAccountRequestGuard: () => async () => ({
    context: { query: { disableCookieCache: true } },
  }),
  createSessionCreationGuard: () => async () => undefined,
}));
vi.mock("@/server/security/turnstile", () => ({
  verifyTurnstileToken: vi.fn(),
  isTurnstileConfigured: false,
}));
vi.mock("@/server/auth/desktop-exchange-plugin", () => ({
  desktopExchangePlugin: () => ({ id: "desktop" }),
}));
vi.mock("@/server/auth/sso-session-plugin", () => ({ ssoSessionPlugin: () => ({ id: "sso" }) }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-request-id": "d2ceca42-a5bd-4719-a6f2-d4eda74e68aa" }),
}));
import { auth } from "@/server/auth/auth";

const recipient = "private-recipient@example.com";
const resetUrl = "https://app.example/reset?token=reset-secret-sentinel";
const verifyUrl = "https://app.example/verify?token=verify-secret-sentinel";
const otp = "937641";
const secretText = `${recipient} ${resetUrl} ${verifyUrl} OTP=${otp}`;
type CallbackOptions = {
  emailAndPassword: {
    sendResetPassword: (data: {
      user: { email: string; name: string };
      url: string;
    }) => Promise<void>;
  };
  emailVerification: {
    sendVerificationEmail: (data: {
      user: { email: string; name: string };
      url: string;
    }) => Promise<void>;
  };
  plugins: Array<{
    id: string;
    options?: { sendVerificationOTP: (data: { email: string; otp: string }) => Promise<void> };
  }>;
};
const options = auth as unknown as CallbackOptions;
const wired = auth as unknown as {
  hooks: { before: (ctx: unknown) => Promise<unknown>; after: unknown };
  emailAndPassword: { onPasswordReset: (data: { user: { email: string } }) => Promise<void> };
};

describe("CF-057 configured authentication hooks", () => {
  it("validates reset newPassword and invokes protection while preserving account context", async () => {
    mocks.protectionBefore.mockClear();
    const ctx = { path: "/reset-password", body: { newPassword: "Valid-Password1!" } };
    expect(await wired.hooks.before(ctx)).toEqual({
      context: { query: { disableCookieCache: true } },
    });
    expect(mocks.protectionBefore).toHaveBeenCalledWith(ctx);
    expect(wired.hooks.after).toBe(mocks.protectionAfter);
    await expect(
      wired.hooks.before({ path: "/reset-password", body: { password: "Valid-Password1!" } }),
    ).rejects.toBeInstanceOf(Error);
  });
  it("clears recovery state for the verified reset user", async () => {
    mocks.recover.mockClear();
    await wired.emailAndPassword.onPasswordReset({ user: { email: recipient } });
    expect(mocks.recover).toHaveBeenCalledWith(recipient);
  });
});

describe("CF-009: actual auth callback logs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  it.each(["development", "production"])(
    "keeps credentials out of all console sinks in %s",
    async (environment) => {
      vi.stubEnv("NODE_ENV", environment);
      const sinks = ["log", "info", "warn", "error", "debug"] as const;
      const output = sinks.map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
      const cases = [
        { value: { delivered: true, reason: null }, status: "provider_accepted" },
        { value: { delivered: false, reason: secretText }, status: "not_delivered" },
        { value: undefined, status: "not_delivered" },
        { value: { delivered: false, reason: "queued" }, status: "queued" },
        { thrown: new Error(secretText, { cause: new Error(secretText) }), status: "failed" },
        { thrown: secretText, status: "failed" },
        { thrown: { message: secretText, body: secretText }, status: "failed" },
      ];
      for (const scenario of cases) {
        output.forEach((spy) => spy.mockClear());
        for (const send of [mocks.reset, mocks.verify, mocks.otp]) {
          if ("thrown" in scenario) send.mockRejectedValue(scenario.thrown);
          else send.mockResolvedValue(scenario.value);
        }
        const user = { email: recipient, name: "Private recipient" };
        await options.emailAndPassword.sendResetPassword({ user, url: resetUrl });
        await options.emailVerification.sendVerificationEmail({ user, url: verifyUrl });
        await options.plugins
          .find((plugin) => plugin.id === "email-otp")!
          .options!.sendVerificationOTP({ email: recipient, otp });
        await vi.waitFor(() => expect(output.flatMap((spy) => spy.mock.calls)).toHaveLength(3));
        const logs = output
          .flatMap((spy) => spy.mock.calls)
          .map((args) => JSON.parse(String(args[0])));
        expect(logs.map((log) => log.template).sort()).toEqual([
          "reset_password",
          "sign_in_otp",
          "verify_email",
        ]);
        for (const log of logs) {
          expect(log).toMatchObject({
            event: "auth.email.delivery",
            status: scenario.status,
            requestId: "d2ceca42-a5bd-4719-a6f2-d4eda74e68aa",
            deliveryId: expect.any(String),
          });
          expect(Object.keys(log).sort()).toEqual([
            "deliveryId",
            "event",
            "level",
            "requestId",
            "status",
            "template",
            "ts",
          ]);
        }
        const serialized = JSON.stringify(output.flatMap((spy) => spy.mock.calls));
        for (const secret of [
          recipient,
          resetUrl,
          verifyUrl,
          "reset-secret-sentinel",
          "verify-secret-sentinel",
          otp,
        ])
          expect(serialized).not.toContain(secret);
      }
      expect(mocks.reset).toHaveBeenCalledWith(
        recipient,
        expect.objectContaining({ action_url: resetUrl }),
      );
      expect(mocks.verify).toHaveBeenCalledWith(
        recipient,
        expect.objectContaining({ action_url: verifyUrl }),
      );
      expect(mocks.otp).toHaveBeenCalledWith(recipient, expect.objectContaining({ otp }));
    },
  );
});
