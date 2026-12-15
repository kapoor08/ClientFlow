// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  current: vi.fn(),
  account: vi.fn(),
  proof: vi.fn(),
  record: vi.fn(),
  rate: vi.fn(),
}));
vi.mock("better-auth/api", async (original) => ({
  ...(await original<typeof import("better-auth/api")>()),
  createAuthMiddleware: (handler: unknown) => handler,
  getAuthoritativeSessionFromCtx: mocks.current,
}));
vi.mock("@/server/auth/platform-mfa", () => ({
  hasPlatformMfaProof: mocks.proof,
  recordPlatformMfaProof: mocks.record,
}));
vi.mock("@/server/rate-limit", () => ({ authRatelimit: { limit: mocks.rate } }));
vi.mock("@/server/db/client", () => ({
  db: { select: () => ({ from: () => ({ where: () => ({ limit: mocks.account }) }) }) },
}));
import { APIError } from "better-auth/api";
import { platformMfaPlugin } from "@/server/auth/platform-mfa-plugin";
const hooks = platformMfaPlugin().hooks;
const ctx = (path: string, returned: unknown = {}) => ({
  path,
  body: { token: "client-controlled-token" },
  context: { returned },
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.current.mockResolvedValue({ user: { id: "admin" }, session: { token: "current" } });
  mocks.account.mockResolvedValue([{ admin: true, enabled: true }]);
  mocks.proof.mockResolvedValue(false);
  mocks.rate.mockResolvedValue({ success: true });
});
describe("native MFA hook boundaries", () => {
  it.each(["enable", "disable", "generate-backup-codes", "get-totp-uri"])(
    "blocks unverified administrator %s",
    async (path) => {
      await expect(
        hooks.before[0].handler(ctx(`/two-factor/${path}`) as never),
      ).rejects.toMatchObject({ statusCode: 403 });
    },
  );
  it("allows initial enrollment and ordinary users without changing their MFA policy", async () => {
    mocks.account.mockResolvedValue([{ admin: true, enabled: false }]);
    await hooks.before[0].handler(ctx("/two-factor/enable") as never);
    expect(mocks.proof).not.toHaveBeenCalled();
    mocks.account.mockResolvedValue([{ admin: false, enabled: true }]);
    await hooks.before[0].handler(ctx("/two-factor/disable") as never);
  });
  it("permits protected management after proof but still requires administrators to keep MFA", async () => {
    mocks.proof.mockResolvedValue(true);
    for (const path of ["enable", "generate-backup-codes", "get-totp-uri"])
      await hooks.before[0].handler(ctx(`/two-factor/${path}`) as never);
    await expect(
      hooks.before[0].handler(ctx("/two-factor/disable") as never),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
  it.each(["verify-totp", "verify-backup-code"])(
    "rate limits authenticated %s per account",
    async (path) => {
      mocks.rate.mockResolvedValue({ success: false });
      await expect(
        hooks.before[0].handler(ctx(`/two-factor/${path}`) as never),
      ).rejects.toMatchObject({ statusCode: 429 });
      expect(mocks.rate).toHaveBeenCalledWith("platform-mfa:admin");
    },
  );
  it("fails closed on limiter outage without returning provider details", async () => {
    mocks.rate.mockRejectedValue(new Error("private provider secret"));
    await expect(
      hooks.before[0].handler(ctx("/two-factor/verify-totp") as never),
    ).rejects.toMatchObject({ statusCode: 503 });
  });
  it("does not attest errors or a token submitted by the client", async () => {
    for (const result of [
      new APIError("UNAUTHORIZED", { message: "invalid" }),
      { success: false },
      null,
    ])
      await hooks.after[0].handler(ctx("/two-factor/verify-totp", result) as never);
    expect(mocks.record).not.toHaveBeenCalled();
  });
  it("attests only the successful native result, preferring the rotated enrollment session", async () => {
    await hooks.after[0].handler(
      ctx("/two-factor/verify-backup-code", { token: "verified-session" }) as never,
    );
    expect(mocks.record).toHaveBeenLastCalledWith("verified-session");
    const context = {
      ...ctx("/two-factor/verify-totp", { token: "old-session" }).context,
      newSession: { session: { token: "new-session" } },
    };
    await hooks.after[0].handler({ path: "/two-factor/verify-totp", context } as never);
    expect(mocks.record).toHaveBeenLastCalledWith("new-session");
    expect(hooks.after[0].matcher({ path: "/sign-in/email-otp" })).toBe(false);
  });
});
