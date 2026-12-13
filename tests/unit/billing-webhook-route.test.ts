// @vitest-environment node
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const effects = vi.hoisted(() => ({
  receive: vi.fn(),
  drain: vi.fn(),
  after: vi.fn(),
  signal: vi.fn(),
  error: vi.fn(),
}));
vi.mock("next/server", async () => ({
  ...(await vi.importActual<typeof import("next/server")>("next/server")),
  after: effects.after,
}));
vi.mock("@/server/billing/event-processor", () => ({ receiveBillingEvent: effects.receive }));
vi.mock("@/server/billing/event-effects", () => ({ drainBillingEffects: effects.drain }));
vi.mock("@/server/status/signals", () => ({
  bumpSignal: effects.signal,
  SIGNAL_KEYS: { STRIPE_WEBHOOK_RECEIVED: "fixture" },
}));
vi.mock("@/server/observability/logger", () => ({ logger: { error: effects.error } }));
// Actual SDK signature verification/route. Processor/outbox are stubbed here;
// their real DB behavior has separate coverage and is not inferred from this test.
import { stripe } from "@/server/third-party/stripe";
import { POST } from "@/app/api/billing/webhook/route";
const secret = "whsec_cf085_fixture_only";
const event = {
  id: "evt_cf085_fixture",
  type: "customer.created",
  created: 1796640000,
  data: { object: { id: "cus_fixture" } },
};
const payload = JSON.stringify(event);
function signed(body = payload, signatureBody = body) {
  const signature = stripe.webhooks.generateTestHeaderString({ payload: signatureBody, secret });
  return new Request("https://fixture.invalid/api/billing/webhook", {
    method: "POST",
    body,
    headers: { "stripe-signature": signature },
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", secret);
  effects.receive.mockResolvedValue({ state: "completed", rowId: "receipt-fixture" });
  effects.drain.mockResolvedValue(undefined);
  effects.signal.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());
describe("production billing webhook HTTP boundary", () => {
  it("rejects missing and tampered signatures before processing or signalling", async () => {
    const missing = await POST(
      new Request("https://fixture.invalid/webhook", { method: "POST", body: payload }),
    );
    const tampered = await POST(signed(payload + " ", payload));
    expect(missing.status).toBe(400);
    expect(tampered.status).toBe(400);
    expect(effects.receive).not.toHaveBeenCalled();
    expect(effects.signal).not.toHaveBeenCalled();
    expect(effects.after).not.toHaveBeenCalled();
  });
  it("acknowledges a verified completed event and defers effects until after response", async () => {
    const response = await POST(signed());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true });
    expect(effects.receive).toHaveBeenCalledWith(event);
    expect(effects.drain).not.toHaveBeenCalled();
    expect(effects.after).toHaveBeenCalledOnce();
    await effects.after.mock.calls[0][0]();
    expect(effects.drain).toHaveBeenCalledWith("receipt-fixture");
  });
  it("acknowledges a completed duplicate with its skip marker", async () => {
    effects.receive.mockResolvedValue({ state: "already_completed", rowId: "receipt-fixture" });
    expect(await (await POST(signed())).json()).toEqual({ received: true, skipped: true });
  });
  it.each(["active", "failed", "legacy_review", "not_found"])(
    "does not acknowledge incomplete processing: %s",
    async (state) => {
      effects.receive.mockResolvedValue({ state });
      const response = await POST(signed());
      expect(response.status).toBe(503);
      expect(response.headers.get("Retry-After")).toBe("30");
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.json()).toHaveProperty("error");
      expect(effects.after).not.toHaveBeenCalled();
      expect(effects.drain).not.toHaveBeenCalled();
    },
  );
  it("returns retryable failure when processing throws", async () => {
    effects.receive.mockRejectedValue(new Error("private fixture error"));
    const response = await POST(signed());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private");
    expect(effects.after).not.toHaveBeenCalled();
  });
  it("contains an effect-drain failure after a successful acknowledgement", async () => {
    effects.drain.mockRejectedValue(new Error("fixture dispatch failure"));
    expect((await POST(signed())).status).toBe(200);
    await expect(effects.after.mock.calls[0][0]()).resolves.toBeUndefined();
    expect(effects.error).toHaveBeenCalledWith("billing.effects_drain.failed", null);
  });
});
