// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ send: vi.fn(), sendNow: vi.fn() }));
vi.mock("@/server/email/send", () => ({
  sendGenericNotification: mocks.send,
  sendEmailNow: mocks.sendNow,
}));
vi.mock("@/server/observability/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/server/queue/inngest-client", () => ({
  inngest: {
    createFunction: (_options: unknown, _trigger: unknown, handler: unknown) => ({ handler }),
  },
}));
import { POST } from "@/app/api/cron/status-email-heartbeat/route";
import { sendEmailFn } from "@/server/queue/functions/send-email";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CRON_SECRET", "fixture-cron");
  vi.stubEnv("STATUS_HEARTBEAT_EMAIL", "private-marker@example.invalid");
});
afterEach(() => vi.unstubAllEnvs());
const request = () =>
  new Request("https://example.invalid/api/cron/status-email-heartbeat", {
    method: "POST",
    headers: { authorization: "Bearer fixture-cron" },
  });

it.each([
  [
    { delivered: false, reason: "queued" },
    { sent: 0, queued: 1, delivery: "queued" },
  ],
  [
    { delivered: true, reason: null },
    { sent: 1, queued: 0, delivery: "provider_accepted" },
  ],
])("distinguishes queue acceptance from provider acceptance", async (result, expected) => {
  mocks.send.mockResolvedValue(result);
  const response = await POST(request());
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject(expected);
  expect(JSON.stringify(body)).not.toContain("private-marker");
});

it.each(["suppressed", "category-disabled", "missing-config", "deleted-account"])(
  "fails a skipped %s heartbeat instead of claiming it sent",
  async (reason) => {
    mocks.send.mockResolvedValue({ delivered: false, reason });
    const response = await POST(request());
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.sent).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("private-marker");
  },
);

it("denies unauthenticated invocations before sending", async () => {
  expect((await POST(new Request("https://example.invalid", { method: "POST" }))).status).toBe(401);
  expect(mocks.send).not.toHaveBeenCalled();
});

it("reports missing heartbeat recipient without sending", async () => {
  vi.stubEnv("STATUS_HEARTBEAT_EMAIL", "");
  expect(await (await POST(request())).json()).toEqual({ ok: true, skipped: "no_recipient" });
  expect(mocks.send).not.toHaveBeenCalled();
});

it("keeps the worker's skipped outcome visible", async () => {
  mocks.sendNow.mockResolvedValue({ delivered: false, reason: "suppressed" });
  const { handler } = sendEmailFn as unknown as { handler: (input: unknown) => Promise<unknown> };
  expect(
    await handler({
      event: { data: {} },
      step: { run: (_name: string, work: () => Promise<unknown>) => work() },
    }),
  ).toEqual({ delivered: false, reason: "suppressed" });
});
