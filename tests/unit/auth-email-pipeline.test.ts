// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ provider: vi.fn(), enqueue: vi.fn(), queued: false }));
vi.mock("@/server/third-party/resend", () => ({ sendTransactionalEmailViaResend: mocks.provider }));
vi.mock("@/server/third-party/emailjs", () => ({
  sendTransactionalEmailViaEmailJs: mocks.provider,
}));
vi.mock("@/server/email/suppressions", () => ({ isSuppressed: vi.fn() }));
vi.mock("@/server/email/category-preferences", () => ({
  categoryForModule: vi.fn(),
  isCategoryAllowed: vi.fn(),
}));
vi.mock("@/server/email/unsubscribe-token", () => ({
  getUnsubscribeUrl: () => "https://app.example/unsubscribe",
}));
vi.mock("@/server/status/signals", () => ({
  bumpSignal: vi.fn().mockResolvedValue(undefined),
  SIGNAL_KEYS: { EMAIL_SEND_SUCCESS: "email_send_success" },
}));
vi.mock("@/server/queue/inngest-client", () => ({
  inngest: { send: mocks.enqueue },
  get isInngestConfigured() {
    return mocks.queued;
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-request-id": "d2ceca42-a5bd-4719-a6f2-d4eda74e68aa" }),
}));
import {
  sendPasswordReset,
  sendVerifyEmail,
  sendSignInOtp,
  sendEmailNow,
  sendGenericNotification,
} from "@/server/email/send";
import { bumpSignal } from "@/server/status/signals";
import { isSuppressed } from "@/server/email/suppressions";
import { isCategoryAllowed } from "@/server/email/category-preferences";

const recipient = "private@example.com";
const secret = "https://app.example/reset?token=secret-sentinel OTP=937641";
describe("email health signals", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queued = false;
    vi.stubEnv("EMAILJS_PUBLIC_KEY", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(["resend", "emailjs"])(
    "awaits the saved %s signal before completing a send",
    async (provider) => {
      vi.stubEnv("EMAILJS_PUBLIC_KEY", provider === "emailjs" ? "fixture-key" : "");
      mocks.provider.mockResolvedValue({ delivered: true, reason: null });
      let release = () => {};
      vi.mocked(bumpSignal).mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );
      let completed = false;
      const pending = sendEmailNow({
        to: recipient,
        subject: "fixture",
        html: "fixture",
        text: "fixture",
        tags: [{ name: "module", value: "security" }],
      }).then(() => {
        completed = true;
      });
      await vi.waitFor(() =>
        expect(bumpSignal).toHaveBeenCalledWith("email_send_success", { provider }),
      );
      expect(completed).toBe(false);
      release();
      await pending;
      expect(completed).toBe(true);
    },
  );

  it("does not mark a skipped provider response healthy", async () => {
    vi.stubEnv("EMAILJS_PUBLIC_KEY", "fixture-key");
    mocks.provider.mockResolvedValue({ delivered: false, reason: "missing-config" });
    expect(
      await sendEmailNow({
        to: recipient,
        subject: "fixture",
        html: "fixture",
        text: "fixture",
        tags: [{ name: "module", value: "security" }],
      }),
    ).toEqual({ delivered: false, reason: "missing-config" });
    expect(bumpSignal).not.toHaveBeenCalled();
  });

  it("reports a queued heartbeat without recording provider success", async () => {
    mocks.queued = true;
    mocks.enqueue.mockResolvedValue({ ids: ["fixture-event"] });
    expect(
      await sendGenericNotification(recipient, { recipient_name: "Fixture", title: "Heartbeat" }),
    ).toEqual({ delivered: false, reason: "queued" });
    expect(mocks.provider).not.toHaveBeenCalled();
    expect(bumpSignal).not.toHaveBeenCalled();
  });

  it.each(["suppressed", "category-disabled"] as const)(
    "reports %s heartbeat without recording success",
    async (reason) => {
      vi.mocked(isSuppressed).mockResolvedValueOnce(reason === "suppressed");
      if (reason === "category-disabled") vi.mocked(isCategoryAllowed).mockResolvedValueOnce(false);
      expect(
        await sendGenericNotification(recipient, { recipient_name: "Fixture", title: "Heartbeat" }),
      ).toEqual({ delivered: false, reason });
      expect(mocks.provider).not.toHaveBeenCalled();
      expect(bumpSignal).not.toHaveBeenCalled();
    },
  );
});
it("CF-073 never sends historical-reference tombstone addresses to either mail provider", async () => {
  for (const providerKey of ["", "emailjs"]) {
    vi.stubEnv("EMAILJS_PUBLIC_KEY", providerKey);
    mocks.provider.mockClear();
    expect(
      await sendEmailNow({
        to: "Deleted-subject@deleted.clientflow.local",
        subject: "Retained task update",
        html: "update",
        text: "update",
        tags: [{ name: "module", value: "security" }],
      }),
    ).toEqual({ delivered: false, reason: "deleted-account" });
    expect(mocks.provider).not.toHaveBeenCalled();
  }
  vi.unstubAllEnvs();
});
describe("CF-009: auth mail provider and queue failures", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queued = false;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });
  it.each(["resend", "emailjs"])(
    "CF-075 excludes non-auth %s recipients, arbitrary tags and provider errors from retry logs",
    async (provider) => {
      vi.stubEnv("EMAILJS_PUBLIC_KEY", provider === "emailjs" ? "public-key" : "");
      const output = ["log", "info", "warn", "error", "debug"].map((method) =>
        vi.spyOn(console, method as "log").mockImplementation(() => {}),
      );
      const stringify = vi.fn(() => secret);
      mocks.provider.mockRejectedValue({
        toString: stringify,
        message: `${recipient} ${secret}`,
        response: { body: secret },
      });
      const pending = sendEmailNow({
        to: recipient,
        subject: secret,
        html: secret,
        text: secret,
        tags: [
          { name: "module", value: "billing" },
          { name: "secret", value: secret },
        ],
      }).catch((error) => error);
      await vi.runAllTimersAsync();
      const failure = await pending;
      expect(failure.message).toBe("Email delivery failed.");
      expect(failure.cause).toBeUndefined();
      const logs = output
        .flatMap((spy) => spy.mock.calls)
        .map(([line]) => JSON.parse(String(line)));
      expect(logs).toHaveLength(3);
      expect(logs.map((log) => log.attempt)).toEqual([1, 2, 3]);
      for (const log of logs)
        expect(log).toMatchObject({ event: "email.send_failed", provider, maxAttempts: 3 });
      for (const value of [
        recipient,
        secret,
        "secret-sentinel",
        "937641",
        "errorMessage",
        '"to":',
        '"tags":',
      ])
        expect(JSON.stringify(logs)).not.toContain(value);
      expect(stringify).not.toHaveBeenCalled();
    },
  );
  it.each(["resend", "emailjs"])(
    "does not log or rethrow %s provider echoes on retry exhaustion",
    async (provider) => {
      vi.stubEnv("EMAILJS_PUBLIC_KEY", provider === "emailjs" ? "test-public-key" : "");
      const output = ["log", "info", "warn", "error", "debug"].map((method) =>
        vi.spyOn(console, method as "log").mockImplementation(() => {}),
      );
      mocks.provider.mockRejectedValue(new Error(`${recipient} ${secret}`));
      const pending = sendEmailNow({
        to: recipient,
        subject: secret,
        html: secret,
        text: secret,
        tags: [
          { name: "module", value: "auth" },
          { name: "category", value: "reset_password" },
        ],
      }).catch((error) => error);
      await vi.runAllTimersAsync();
      const error = await pending;
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe("Authentication email delivery failed.");
      expect(error.cause).toBeUndefined();
      expect(mocks.provider).toHaveBeenCalledTimes(3);
      const logs = output
        .flatMap((spy) => spy.mock.calls)
        .map((args) => JSON.parse(String(args[0])));
      expect(logs).toHaveLength(3);
      expect(logs.map((log) => log.attempt)).toEqual([1, 2, 3]);
      for (const log of logs)
        expect(log).toMatchObject({
          event: "auth.email.retry",
          provider,
          template: "reset_password",
          maxAttempts: 3,
          requestId: "d2ceca42-a5bd-4719-a6f2-d4eda74e68aa",
        });
      const serialized = JSON.stringify(logs);
      for (const value of [
        recipient,
        secret,
        "secret-sentinel",
        "937641",
        "errorMessage",
        "errorStack",
      ])
        expect(serialized).not.toContain(value);
    },
  );
  it("does not stringify non-Error provider rejections or arbitrary template tags", async () => {
    vi.stubEnv("EMAILJS_PUBLIC_KEY", "");
    const output = vi.spyOn(console, "warn").mockImplementation(() => {});
    const stringify = vi.fn(() => secret);
    mocks.provider.mockRejectedValue({ toString: stringify });
    const pending = sendEmailNow({
      to: recipient,
      subject: secret,
      html: secret,
      text: secret,
      tags: [
        { name: "module", value: "auth" },
        { name: "category", value: secret },
      ],
    }).catch((error) => error);
    await vi.runAllTimersAsync();
    expect((await pending).message).toBe("Authentication email delivery failed.");
    expect(stringify).not.toHaveBeenCalled();
    expect(output).toHaveBeenCalledTimes(3);
    expect(output.mock.calls.every(([line]) => JSON.parse(String(line)).template === "auth")).toBe(
      true,
    );
    expect(JSON.stringify(output.mock.calls)).not.toContain(secret);
  });
  it("reports queued auth mail explicitly without calling a provider", async () => {
    mocks.queued = true;
    mocks.enqueue.mockResolvedValue({ ids: ["event-123"] });
    const result = await sendPasswordReset(recipient, {
      recipient_name: "Private",
      action_url: secret,
      expires_at: "soon",
      support_email: "support@example.com",
    });
    expect(result).toEqual({ delivered: false, reason: "queued" });
    expect(mocks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "email/send.requested",
        data: expect.objectContaining({ html: expect.stringContaining(secret) }),
      }),
    );
    expect(mocks.provider).not.toHaveBeenCalled();
  });
  it.each(["verify", "reset", "otp"])(
    "prevents raw queue errors escaping the %s auth-mail entrypoint",
    async (template) => {
      mocks.queued = true;
      mocks.enqueue.mockRejectedValue(new Error(secret));
      const promise =
        template === "verify"
          ? sendVerifyEmail(recipient, {
              recipient_name: "Private",
              action_url: secret,
              expires_at: "soon",
              app_url: "https://app.example",
            })
          : template === "reset"
            ? sendPasswordReset(recipient, {
                recipient_name: "Private",
                action_url: secret,
                expires_at: "soon",
                support_email: "support@example.com",
              })
            : sendSignInOtp(recipient, {
                recipient_name: "Private",
                otp: "937641",
                expires_in_minutes: "10",
              });
      const error = await promise.catch((value) => value);
      expect(error.message).toBe("Authentication email enqueue failed.");
      expect(error.cause).toBeUndefined();
      expect(mocks.provider).not.toHaveBeenCalled();
    },
  );
});
