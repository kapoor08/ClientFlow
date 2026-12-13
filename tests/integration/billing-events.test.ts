import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";
const effects = vi.hoisted(() => ({
  retrieve: vi.fn(),
  changed: vi.fn(),
  available: vi.fn(),
  failed: vi.fn(),
  webhook: vi.fn(),
  analytics: vi.fn(),
  after: vi.fn(),
}));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("next/server", async () => ({
  ...(await vi.importActual<typeof import("next/server")>("next/server")),
  after: effects.after,
}));
vi.mock("@/server/third-party/stripe", async () => {
  const { default: SDK } = await import("stripe");
  return {
    stripe: {
      webhooks: new SDK("sk_test_fixture_only").webhooks,
      subscriptions: { retrieve: effects.retrieve },
    },
    withStripeBreaker: async (_name: string, fn: () => Promise<unknown>) => fn(),
  };
});
vi.mock("@/server/email/triggers", () => ({
  onPaymentFailed: effects.failed,
  onInvoiceAvailable: effects.available,
  onSubscriptionChanged: effects.changed,
}));
vi.mock("@/server/webhooks/dispatch", () => ({ dispatchWebhookEvent: effects.webhook }));
vi.mock("@/lib/analytics/server", () => ({
  captureServerEvent: effects.analytics,
  orgDistinctId: (id: string) => `org:${id}`,
}));
vi.mock("@/server/status/signals", () => ({
  bumpSignal: vi.fn().mockResolvedValue(undefined),
  SIGNAL_KEYS: { STRIPE_WEBHOOK_RECEIVED: "fixture" },
}));
vi.mock("@/server/observability/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/server/auth/admin-guard", () => ({
  guardAdmin: async () => ({ user: { id: "owner", isPlatformAdmin: true } }),
}));
import {
  db,
  setup,
  reset,
  cleanup,
  raw,
  table,
  billingMigrationBackfill,
  applyProviderInvoiceMigration,
} from "./transaction-harness";
import { user } from "@/db/auth-schema";
import { organizations, organizationMemberships, roles } from "@/db/schemas/access";
import {
  billingWebhookEvents as events,
  billingEventEffects as outbox,
  subscriptions,
  plans,
  invoices,
  organizationCurrentSubscriptions,
  billingResourceClaims,
} from "@/db/schemas/billing";
import { POST } from "@/app/api/billing/webhook/route";
import { POST as adminReplay } from "@/app/api/admin/billing-webhook-events/[id]/replay/route";
import { GET as recoveryCron } from "@/app/api/cron/billing-events/route";
import { processBillingEvent, recoverBillingEvents } from "@/server/billing/event-processor";
import { drainBillingEffects } from "@/server/billing/event-effects";
import { listBillingWebhookEvents } from "@/server/admin/billing-webhook-events";
import { NextRequest } from "next/server";
const secret = "whsec_cf027_fixture_only",
  cronSecret = "cf027-cron-fixture-only";
const previous = { stripe: process.env.STRIPE_WEBHOOK_SECRET, cron: process.env.CRON_SECRET };
const subscription = {
  id: "sub_fixture",
  object: "subscription",
  metadata: { organizationId: "billing-org", planCode: "professional" },
  customer: "cus_fixture",
  status: "active",
  start_date: 1700000000,
  cancel_at_period_end: false,
  canceled_at: null,
  trial_end: null,
  items: {
    data: [
      {
        plan: { interval: "month" },
        price: { id: "price_pro" },
        current_period_start: 1700000000,
        current_period_end: 1702592000,
      },
    ],
  },
};
const invoice = {
  id: "in_fixture",
  object: "invoice",
  subscription: "sub_fixture",
  number: "INV-fixture",
  currency: "usd",
  amount_due: 5000,
  amount_paid: 5000,
  hosted_invoice_url: "https://invoice.example.invalid/view",
  due_date: 1702592000,
  status_transitions: { paid_at: 1700000000 },
};
function event(type = "invoice.paid", object: unknown = invoice, id = "evt_fixture") {
  return { id, object: "event", type, created: 1700000000, livemode: false, data: { object } };
}
function signed(payload: ReturnType<typeof event>) {
  const body = JSON.stringify(payload);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret });
  return new Request("https://app.example/api/billing/webhook", {
    method: "POST",
    headers: { "stripe-signature": signature },
    body,
  });
}
async function seedSubscription() {
  await db.insert(subscriptions).values({
    id: "base-sub",
    organizationId: "billing-org",
    planId: "plan-pro",
    status: "active",
    stripeSubscriptionId: "sub_fixture",
    stripeCustomerId: "cus_fixture",
  });
}
const receipt = async () => (await db.select().from(events))[0];
const effectRows = () => db.select().from(outbox);
const expireClaim = async () => {
  await raw(
    `update ${table("billing_webhook_events")} set lease_expires_at = clock_timestamp() - interval '1 second' where processing_state='processing'`,
  );
  await raw(
    `update ${table("billing_resource_claims")} set lease_expires_at = clock_timestamp() - interval '1 second' where claim_token is not null`,
  );
};
function noDispatch() {
  for (const fn of [
    effects.changed,
    effects.available,
    effects.failed,
    effects.webhook,
    effects.analytics,
  ])
    expect(fn).not.toHaveBeenCalled();
}
beforeAll(async () => {
  process.env.STRIPE_WEBHOOK_SECRET = secret;
  process.env.CRON_SECRET = cronSecret;
  await setup();
});
afterAll(async () => {
  await cleanup();
  if (previous.stripe === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
  else process.env.STRIPE_WEBHOOK_SECRET = previous.stripe;
  if (previous.cron === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previous.cron;
});
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  await reset();
  for (const fn of Object.values(effects)) fn.mockResolvedValue(undefined);
  effects.retrieve.mockResolvedValue(subscription);
  await db.batch([
    db
      .insert(user)
      .values({ id: "owner", name: "Owner", email: "billing-fixture@example.invalid" }),
    db
      .insert(organizations)
      .values({ id: "billing-org", name: "Billing fixture", slug: "billing-fixture" }),
    db
      .insert(roles)
      .values({ id: "owner-role", scope: "organization", key: "owner", name: "Owner" }),
    db.insert(organizationMemberships).values({
      id: "member",
      organizationId: "billing-org",
      userId: "owner",
      roleId: "owner-role",
      status: "active",
    }),
    db.insert(plans).values({
      id: "plan-pro",
      code: "professional",
      name: "Professional",
      stripeMonthlyPriceId: "price_pro",
    }),
  ]);
});
describe("CF-027 real billing event ownership and durable effects", () => {
  it("migration preserves completed receipts and quarantines previously unprocessed receipts", () => {
    expect(billingMigrationBackfill).toEqual([
      { id: "legacy-done", processing_state: "completed", processing_error: null },
      {
        id: "legacy-review",
        processing_state: "legacy_review",
        processing_error: "Legacy unprocessed event requires reconciliation.",
      },
    ]);
  });
  it.each([false, true])(
    "rejects missing/invalid signatures before receipt creation: invalid=%s",
    async (invalid) => {
      const response = await POST(
        new Request("https://app.example/api/billing/webhook", {
          method: "POST",
          headers: invalid ? { "stripe-signature": "invalid" } : {},
          body: "{}",
        }),
      );
      expect(response.status).toBe(400);
      expect(await db.select().from(events)).toHaveLength(0);
      noDispatch();
    },
  );
  it("concurrent signed deliveries commit one invoice transition and one set of durable effects", async () => {
    await seedSubscription();
    const responses = await Promise.all(Array.from({ length: 8 }, () => POST(signed(event()))));
    for (const response of responses) expect([200, 503]).toContain(response.status);
    expect((await POST(signed(event()))).status).toBe(200);
    expect(await db.select().from(invoices)).toHaveLength(1);
    expect(await receipt()).toMatchObject({
      processingState: "completed",
      attempts: 1,
      claimToken: null,
      processingError: null,
    });
    expect(await effectRows()).toHaveLength(3);
    noDispatch();
    await Promise.all([drainBillingEffects(), drainBillingEffects(), drainBillingEffects()]);
    expect(effects.available).toHaveBeenCalledOnce();
    expect(effects.webhook).toHaveBeenCalledOnce();
    expect(effects.analytics).toHaveBeenCalledOnce();
    expect((await effectRows()).every((row) => row.state === "dispatched")).toBe(true);
  });
  it("admin replay cannot bypass an active provider claim, and stale workers cannot commit after takeover", async () => {
    let entered!: () => void, release!: (value: typeof subscription) => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    effects.retrieve.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const payload = event("checkout.session.completed", {
      metadata: { organizationId: "billing-org", planCode: "professional" },
      customer: "cus_fixture",
      subscription: "sub_fixture",
    });
    const original = POST(signed(payload));
    await enteredPromise;
    const active = await receipt();
    expect(
      (
        await adminReplay(new NextRequest("https://app.example/admin-replay", { method: "POST" }), {
          params: Promise.resolve({ id: active.id }),
        })
      ).status,
    ).toBe(409);
    await expireClaim();
    expect((await POST(signed(payload))).status).toBe(200);
    release(subscription);
    expect((await original).status).toBe(503);
    expect(await db.select().from(subscriptions)).toHaveLength(1);
    expect(await db.select().from(organizationCurrentSubscriptions)).toHaveLength(1);
    expect(await receipt()).toMatchObject({
      processingState: "completed",
      attempts: 2,
      claimToken: null,
    });
  });
  it("preparation failure after staging writes executes none of them and a later retry succeeds", async () => {
    const original = db.select.bind(db);
    vi.spyOn(db, "select")
      .mockImplementationOnce(original)
      .mockImplementationOnce(original)
      .mockImplementationOnce(original)
      .mockImplementationOnce(() => {
        throw new Error("intentional preparation read failure");
      });
    const payload = event("customer.subscription.created", subscription);
    expect((await POST(signed(payload))).status).toBe(503);
    expect((await receipt()).processingState).toBe("failed");
    expect(await db.select().from(subscriptions)).toHaveLength(0);
    expect(await effectRows()).toHaveLength(0);
    noDispatch();
    vi.restoreAllMocks();
    expect((await POST(signed(payload))).status).toBe(200);
    expect(await db.select().from(subscriptions)).toHaveLength(1);
    expect(await effectRows()).toHaveLength(1);
  });
  it("late completion failure rolls back invoice, durable effects and processed marker", async () => {
    await seedSubscription();
    await raw(
      `alter table ${table("billing_webhook_events")} add constraint cf024_reject check (processing_state <> 'completed')`,
    );
    expect((await POST(signed(event()))).status).toBe(503);
    expect(await db.select().from(invoices)).toHaveLength(0);
    expect(await effectRows()).toHaveLength(0);
    expect(await receipt()).toMatchObject({ processingState: "processing", processedAt: null });
    await raw(`alter table ${table("billing_webhook_events")} drop constraint cf024_reject`);
    expect((await POST(signed(event()))).status).toBe(503);
    noDispatch();
    await expireClaim();
    expect((await POST(signed(event()))).status).toBe(200);
    expect(await db.select().from(invoices)).toHaveLength(1);
    expect(await effectRows()).toHaveLength(3);
  });
  it("a lost commit acknowledgement does not repeat billing mutations or notification intents", async () => {
    await seedSubscription();
    const original = db.batch.bind(db);
    vi.spyOn(db, "batch").mockImplementationOnce(async (queries) => {
      await original(queries);
      throw new Error("simulated lost commit acknowledgement");
    });
    expect((await POST(signed(event()))).status).toBe(503);
    expect(await receipt()).toMatchObject({ processingState: "completed", attempts: 1 });
    expect(await db.select().from(invoices)).toHaveLength(1);
    expect(await effectRows()).toHaveLength(3);
    const response = await POST(signed(event()));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ skipped: true });
    expect(await effectRows()).toHaveLength(3);
    noDispatch();
  });
  it("durable notification errors are quarantined and event/admin retries do not resend them", async () => {
    await seedSubscription();
    expect((await POST(signed(event()))).status).toBe(200);
    effects.available.mockRejectedValueOnce(
      new Error("accepted send with missing acknowledgement"),
    );
    await drainBillingEffects();
    await drainBillingEffects();
    expect(effects.available).toHaveBeenCalledOnce();
    expect((await effectRows()).filter((row) => row.state === "uncertain")).toHaveLength(1);
    expect((await POST(signed(event()))).status).toBe(200);
    await drainBillingEffects();
    expect(effects.available).toHaveBeenCalledOnce();
    const row = await receipt();
    expect(
      (
        await adminReplay(new NextRequest("https://app.example/replay", { method: "POST" }), {
          params: Promise.resolve({ id: row.id }),
        })
      ).status,
    ).toBe(409);
    const review = await listBillingWebhookEvents({ status: "failed" });
    expect(review.data[0]).toMatchObject({ processingState: "completed", uncertainEffects: 1 });
  });
  it("interrupted dispatches are never reclaimed as fresh sends", async () => {
    await seedSubscription();
    await POST(signed(event()));
    await raw(
      `update ${table("billing_event_effects")} set state='dispatching',claim_token='interrupted',lease_expires_at=clock_timestamp() + interval '1 minute' where payload->>'kind'='invoice_available'`,
    );
    await drainBillingEffects();
    expect(effects.available).not.toHaveBeenCalled();
    await raw(
      `update ${table("billing_event_effects")} set lease_expires_at=clock_timestamp() - interval '1 second' where state='dispatching'`,
    );
    await drainBillingEffects();
    expect(effects.available).not.toHaveBeenCalled();
    expect((await effectRows()).some((row) => row.state === "uncertain")).toBe(true);
  });
  it("authenticated recovery processes pending receipts and effects without a new Stripe delivery", async () => {
    await seedSubscription();
    const payload = event();
    await db.insert(events).values({
      id: "abandoned",
      provider: "stripe",
      eventId: payload.id,
      eventType: payload.type,
      payload,
    });
    expect((await recoveryCron(new Request("https://app.example/recover"))).status).toBe(401);
    noDispatch();
    const response = await recoveryCron(
      new Request("https://app.example/recover", {
        headers: { Authorization: `Bearer ${cronSecret}` },
      }),
    );
    expect(response.status).toBe(200);
    expect((await receipt()).processingState).toBe("completed");
    expect(effects.available).toHaveBeenCalledOnce();
    expect((await effectRows()).every((row) => row.state === "dispatched")).toBe(true);
  });
  it("legacy receipts require reconciliation instead of blind provider/admin replay", async () => {
    await seedSubscription();
    const payload = event();
    await db.insert(events).values({
      id: "legacy",
      provider: "stripe",
      eventId: payload.id,
      eventType: payload.type,
      payload,
      processingState: "legacy_review",
    });
    expect((await POST(signed(payload))).status).toBe(503);
    expect(
      (
        await adminReplay(new NextRequest("https://app.example/replay", { method: "POST" }), {
          params: Promise.resolve({ id: "legacy" }),
        })
      ).status,
    ).toBe(409);
    expect((await recoverBillingEvents()).examined).toBe(0);
    expect((await receipt()).attempts).toBe(0);
    expect(await db.select().from(invoices)).toHaveLength(0);
    noDispatch();
  });
  it("rejects a corrupted stored payload without applying a different event", async () => {
    await seedSubscription();
    await db.insert(events).values({
      id: "bad",
      provider: "stripe",
      eventId: "evt_expected",
      eventType: "invoice.paid",
      payload: event("invoice.paid", invoice, "evt_other"),
    });
    expect((await processBillingEvent("bad")).state).toBe("failed");
    expect(await db.select().from(invoices)).toHaveLength(0);
    noDispatch();
  });
  it("preserves the first verified payload when a duplicate event ID carries different data", async () => {
    await seedSubscription();
    const original = event();
    await db.insert(events).values({
      id: "stored",
      provider: "stripe",
      eventId: original.id,
      eventType: original.type,
      payload: original,
    });
    expect(
      (await POST(signed(event("invoice.payment_failed", { ...invoice, amount_paid: 0 })))).status,
    ).toBe(200);
    expect((await db.select().from(invoices))[0].status).toBe("paid");
    expect((await receipt()).eventType).toBe("invoice.paid");
  });
  it("receipt storage failure fails closed before subscription retrieval", async () => {
    await raw(
      `alter table ${table("billing_webhook_events")} add constraint cf024_reject check (event_id <> 'evt_fixture')`,
    );
    expect(
      (
        await POST(
          signed(
            event("checkout.session.completed", {
              metadata: { organizationId: "billing-org", planCode: "professional" },
              customer: "cus_fixture",
              subscription: "sub_fixture",
            }),
          ),
        )
      ).status,
    ).toBe(503);
    expect(effects.retrieve).not.toHaveBeenCalled();
    expect(await db.select().from(subscriptions)).toHaveLength(0);
    noDispatch();
  });
  it.each([
    ["customer.subscription.created", subscription],
    ["customer.subscription.updated", { ...subscription, cancel_at_period_end: true }],
    ["customer.subscription.deleted", subscription],
    ["invoice.payment_failed", { ...invoice, amount_paid: 0 }],
  ] as const)("commits %s once under duplicate deliveries", async (type, object) => {
    if (type === "customer.subscription.deleted")
      effects.retrieve.mockResolvedValue({
        ...subscription,
        status: "canceled",
        canceled_at: 1700000100,
        ended_at: 1700000100,
      });
    if (type !== "customer.subscription.created") await seedSubscription();
    const payload = event(type, object);
    expect((await POST(signed(payload))).status).toBe(200);
    const count = (await effectRows()).length;
    expect((await POST(signed(payload))).status).toBe(200);
    expect(await effectRows()).toHaveLength(count);
    expect((await receipt()).attempts).toBe(1);
    if (type === "invoice.payment_failed") expect(await db.select().from(invoices)).toHaveLength(1);
    else expect(await db.select().from(subscriptions)).toHaveLength(1);
    if (type === "customer.subscription.deleted")
      expect((await db.select().from(subscriptions))[0].status).toBe("canceled");
    noDispatch();
  });
  it("refund processing commits the refund transition and one webhook intent", async () => {
    await seedSubscription();
    await db.insert(invoices).values({
      id: "invoice",
      organizationId: "billing-org",
      subscriptionId: "base-sub",
      externalInvoiceId: "in_fixture",
      status: "paid",
      currencyCode: "USD",
      amountDueCents: 5000,
      amountPaidCents: 5000,
    });
    const payload = event("charge.refunded", {
      id: "ch_fixture",
      invoice: "in_fixture",
      amount: 5000,
      amount_refunded: 5000,
      currency: "usd",
      refunds: { data: [{ reason: "requested_by_customer" }] },
    });
    expect((await POST(signed(payload))).status).toBe(200);
    expect((await POST(signed(payload))).status).toBe(200);
    expect((await db.select().from(invoices))[0]).toMatchObject({
      status: "refunded",
      amountRefundedCents: 5000,
    });
    expect(await effectRows()).toHaveLength(1);
    noDispatch();
  });
  it("unknown event types complete as explicit no-ops", async () => {
    expect((await POST(signed(event("customer.created", { id: "cus_fixture" })))).status).toBe(200);
    expect(await effectRows()).toHaveLength(0);
    expect((await receipt()).processingState).toBe("completed");
    noDispatch();
  });
});

describe("CF-028 provider invoice identity and lifecycle", () => {
  const rows = () => db.select().from(invoices);
  const deliver = (type: string, object: unknown, id: string) =>
    POST(signed(event(type, object, id)));
  const failedInvoice = { ...invoice, amount_paid: 0 };
  const refund = (amount: number) => ({
    id: "ch_fixture",
    object: "charge",
    invoice: invoice.id,
    amount: 5000,
    amount_refunded: amount,
    currency: "usd",
    refunds: { data: [{ reason: "requested_by_customer" }] },
  });

  it.each(["invoice.payment_failed", "invoice.paid"])(
    "converges concurrent distinct %s events on one stable row",
    async (type) => {
      await seedSubscription();
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          deliver(type, type === "invoice.paid" ? invoice : failedInvoice, `evt_identity_${i}`),
        ),
      );
      expect(results.every((x) => [200, 503].includes(x.status))).toBe(true);
      await recoverBillingEvents();
      expect(await rows()).toHaveLength(1);
      const [initial] = await rows();
      expect(
        (await deliver(type, type === "invoice.paid" ? invoice : failedInvoice, "evt_again"))
          .status,
      ).toBe(200);
      expect((await rows())[0].id).toBe(initial.id);
      expect((await db.select().from(events)).every((x) => x.processingState === "completed")).toBe(
        true,
      );
    },
  );

  it("updates failure metadata while preserving dunning progress", async () => {
    await seedSubscription();
    expect((await deliver("invoice.payment_failed", failedInvoice, "evt_fail1")).status).toBe(200);
    await raw(`update ${table("invoices")} set dunning_stage=2,last_dunning_at=now()`);
    const [before] = await rows();
    expect(
      (await deliver("invoice.payment_failed", { ...failedInvoice, amount_due: 6200 }, "evt_fail2"))
        .status,
    ).toBe(200);
    expect((await rows())[0]).toMatchObject({
      id: before.id,
      amountDueCents: 6200,
      dunningStage: 2,
      lastDunningAt: before.lastDunningAt,
      status: "payment_failed",
    });
  });

  it("concurrent failure and payment converge on paid without losing amounts", async () => {
    await seedSubscription();
    const results = await Promise.all([
      deliver("invoice.payment_failed", failedInvoice, "evt_fail"),
      deliver("invoice.paid", invoice, "evt_paid"),
    ]);
    expect(results.every((x) => [200, 503].includes(x.status))).toBe(true);
    await recoverBillingEvents();
    expect(await rows()).toHaveLength(1);
    expect((await rows())[0]).toMatchObject({
      status: "paid",
      amountPaidCents: 5000,
      dunningStage: 0,
    });
  });

  it("failure, payment, refund and late events preserve one invoice and its refund", async () => {
    await seedSubscription();
    expect((await deliver("invoice.payment_failed", failedInvoice, "evt_fail")).status).toBe(200);
    const [initial] = await rows();
    await raw(`update ${table("invoices")} set dunning_stage=3,last_dunning_at=now()`);
    expect((await deliver("invoice.paid", invoice, "evt_paid")).status).toBe(200);
    expect((await rows())[0]).toMatchObject({
      id: initial.id,
      status: "paid",
      dunningStage: 0,
      lastDunningAt: null,
    });
    expect((await deliver("charge.refunded", refund(5000), "evt_refund")).status).toBe(200);
    const [refunded] = await rows();
    expect(
      (
        await deliver(
          "invoice.payment_failed",
          { ...failedInvoice, amount_due: 9999 },
          "evt_late_fail",
        )
      ).status,
    ).toBe(200);
    expect((await deliver("invoice.paid", invoice, "evt_late_paid")).status).toBe(200);
    expect(await rows()).toHaveLength(1);
    expect((await rows())[0]).toMatchObject({
      id: initial.id,
      status: "refunded",
      amountPaidCents: 5000,
      amountDueCents: 5000,
      amountRefundedCents: 5000,
      refundedAt: refunded.refundedAt,
      paidAt: refunded.paidAt,
    });
  });

  it("partial refund cannot reduce a recorded refund or overwrite full-refund state", async () => {
    await seedSubscription();
    expect((await deliver("invoice.paid", invoice, "evt_paid")).status).toBe(200);
    for (const [i, amount] of [3000, 1000, 5000, 2000].entries()) {
      expect((await deliver("charge.refunded", refund(amount), `evt_refund_${i}`)).status).toBe(
        200,
      );
      expect((await rows())[0]).toMatchObject({
        amountRefundedCents: i < 2 ? 3000 : 5000,
        status: i < 2 ? "partially_refunded" : "refunded",
      });
    }
  });

  it.each(["invoice.paid", "invoice.payment_failed"])(
    "%s cannot take another tenant's identity",
    async (type) => {
      await seedSubscription();
      await db.insert(organizations).values({ id: "other-org", slug: "other-org", name: "Other" });
      await db.insert(invoices).values({
        id: "owned-elsewhere",
        organizationId: "other-org",
        externalInvoiceId: invoice.id,
        status: "payment_failed",
        amountDueCents: 777,
      });
      expect((await deliver(type, invoice, "evt_collision")).status).toBe(503);
      expect((await rows())[0]).toMatchObject({
        id: "owned-elsewhere",
        organizationId: "other-org",
        amountDueCents: 777,
      });
      expect(await effectRows()).toHaveLength(0);
      expect((await receipt()).processedAt).toBeNull();
    },
  );

  it.each(["invoice.paid", "invoice.payment_failed"])(
    "%s cannot reassign another subscription's identity",
    async (type) => {
      await seedSubscription();
      await db.insert(subscriptions).values({
        id: "other-sub",
        organizationId: "billing-org",
        planId: "plan-pro",
        status: "active",
      });
      await db.insert(invoices).values({
        id: "other-sub-invoice",
        organizationId: "billing-org",
        subscriptionId: "other-sub",
        externalInvoiceId: invoice.id,
        status: "payment_failed",
      });
      expect((await deliver(type, invoice, "evt_collision")).status).toBe(503);
      expect((await rows())[0].subscriptionId).toBe("other-sub");
      expect(await effectRows()).toHaveLength(0);
    },
  );

  it.each(["invoice.paid", "invoice.payment_failed"])(
    "%s cannot convert a manual invoice",
    async (type) => {
      await seedSubscription();
      await db.insert(invoices).values({
        id: "manual",
        amountDueCents: 0,
        amountPaidCents: 0,
        organizationId: "billing-org",
        subscriptionId: "base-sub",
        externalInvoiceId: invoice.id,
        status: "draft",
        isManual: true,
      });
      expect((await deliver(type, invoice, "evt_collision")).status).toBe(503);
      expect((await rows())[0]).toMatchObject({ id: "manual", isManual: true, status: "draft" });
      expect(await effectRows()).toHaveLength(0);
    },
  );

  it("allows independent manual NULL identities and rejects direct duplicate provider writes", async () => {
    await db.insert(invoices).values(
      ["manual1", "manual2"].map((id) => ({
        id,
        organizationId: "billing-org",
        isManual: true,
        status: "draft",
        amountDueCents: 0,
        amountPaidCents: 0,
      })),
    );
    await db.insert(invoices).values({
      id: "provider1",
      organizationId: "billing-org",
      externalInvoiceId: invoice.id,
      status: "paid",
    });
    await expect(
      db.insert(invoices).values({
        id: "provider2",
        organizationId: "billing-org",
        externalInvoiceId: invoice.id,
        status: "paid",
      }),
    ).rejects.toThrow();
    expect(await rows()).toHaveLength(3);
  });

  it("migration rejects legacy duplicates without deleting or merging financial records", async () => {
    await raw(`drop index ${table("invoices_external_invoice_unique")}`);
    await raw(
      `create index invoices_external_invoice_idx on ${table("invoices")} (external_invoice_id)`,
    );
    try {
      await db.insert(invoices).values(
        ["duplicate1", "duplicate2"].map((id) => ({
          id,
          organizationId: "billing-org",
          externalInvoiceId: invoice.id,
          status: "paid",
        })),
      );
      await expect(applyProviderInvoiceMigration()).rejects.toThrow(
        "reconcile duplicate provider invoices",
      );
      expect(await rows()).toHaveLength(2);
    } finally {
      await raw(`delete from ${table("invoices")}`);
      await applyProviderInvoiceMigration();
    }
  });

  it("migration upgrades an existing partial unique index", async () => {
    await raw(`drop index ${table("invoices_external_invoice_unique")}`);
    await raw(
      `create unique index invoices_external_invoice_unique on ${table("invoices")} (external_invoice_id) where external_invoice_id is not null`,
    );
    await applyProviderInvoiceMigration();
    await seedSubscription();
    expect((await deliver("invoice.paid", invoice, "evt_after_migration")).status).toBe(200);
    expect((await deliver("invoice.paid", invoice, "evt_after_migration2")).status).toBe(200);
    expect(await rows()).toHaveLength(1);
  });
});

describe("CF-029 dependency recovery and resource ordering", () => {
  const deliver = (type: string, object: unknown, id: string, created = 1700000000) =>
    POST(signed({ ...event(type, object, id), created }));
  const canceled = {
    ...subscription,
    status: "canceled",
    canceled_at: 1700000010,
    ended_at: 1700000010,
  };
  const refund = {
    id: "ch_order",
    object: "charge",
    invoice: invoice.id,
    amount: 5000,
    amount_refunded: 5000,
    currency: "usd",
  };

  it.each(["invoice.paid", "invoice.payment_failed"])(
    "current and expanded %s references defer then recover without silent acknowledgement",
    async (type) => {
      const currentInvoice = {
        ...invoice,
        subscription: undefined,
        parent: {
          type: "subscription_details",
          subscription_details: { subscription: subscription.id },
        },
      };
      expect((await deliver(type, currentInvoice, "evt_current_shape")).status).toBe(503);
      expect((await receipt()).processingState).toBe("deferred");
      expect(
        (await deliver("customer.subscription.created", subscription, "evt_dependency")).status,
      ).toBe(200);
      await recoverBillingEvents();
      expect((await db.select().from(invoices))[0].externalInvoiceId).toBe(invoice.id);
      expect(
        (
          await deliver(
            type,
            {
              ...currentInvoice,
              id: "in_expanded_current",
              parent: {
                type: "subscription_details",
                subscription_details: { subscription: { id: subscription.id } },
              },
            },
            "evt_expanded_current",
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await deliver(
            type,
            { ...invoice, id: "in_expanded_legacy", subscription: { id: subscription.id } },
            "evt_expanded_legacy",
          )
        ).status,
      ).toBe(200);
      expect(await db.select().from(invoices)).toHaveLength(3);
    },
  );

  it.each(["invoice.paid", "invoice.payment_failed"])(
    "%s before subscription converges through authenticated recovery",
    async (type) => {
      expect((await deliver(type, invoice, "evt_early")).status).toBe(503);
      expect(await receipt()).toMatchObject({ processingState: "deferred", processedAt: null });
      expect(await db.select().from(invoices)).toHaveLength(0);
      expect(await effectRows()).toHaveLength(0);
      expect(
        (await deliver("customer.subscription.created", subscription, "evt_sub", 1700000001))
          .status,
      ).toBe(200);
      const response = await recoveryCron(
        new Request("https://app.example/recover", {
          headers: { Authorization: `Bearer ${cronSecret}` },
        }),
      );
      expect(response.status).toBe(200);
      expect(await db.select().from(invoices)).toHaveLength(1);
      expect((await db.select().from(events)).every((x) => x.processingState === "completed")).toBe(
        true,
      );
    },
  );

  it("an older refund deferred before its invoice is not suppressed by a newer payment watermark", async () => {
    await seedSubscription();
    expect((await deliver("charge.refunded", refund, "evt_refund_first", 1700000000)).status).toBe(
      503,
    );
    expect((await receipt()).processingState).toBe("deferred");
    expect((await deliver("invoice.paid", invoice, "evt_invoice_later", 1700000020)).status).toBe(
      200,
    );
    await recoverBillingEvents();
    expect((await db.select().from(invoices))[0]).toMatchObject({
      status: "refunded",
      amountRefundedCents: 5000,
    });
    expect((await db.select().from(events)).every((x) => x.processingState === "completed")).toBe(
      true,
    );
  });

  it("deletion before local creation reconstructs cancellation and ignores a delayed older creation", async () => {
    effects.retrieve.mockResolvedValue(canceled);
    expect(
      (await deliver("customer.subscription.deleted", canceled, "evt_deleted", 1700000020)).status,
    ).toBe(200);
    expect((await db.select().from(subscriptions))[0]).toMatchObject({
      status: "canceled",
      endedAt: new Date(1700000010000),
    });
    const effectCount = (await effectRows()).length;
    expect(
      (await deliver("customer.subscription.created", subscription, "evt_created", 1700000010))
        .status,
    ).toBe(200);
    expect((await db.select().from(subscriptions))[0].status).toBe("canceled");
    expect(await db.select().from(subscriptions)).toHaveLength(1);
    expect(await effectRows()).toHaveLength(effectCount);
    expect(effects.retrieve).toHaveBeenCalledOnce();
  });

  it("strictly older subscription updates complete without writes or notifications", async () => {
    effects.retrieve.mockResolvedValue({ ...subscription, cancel_at_period_end: true });
    expect(
      (await deliver("customer.subscription.updated", subscription, "evt_new", 1700000020)).status,
    ).toBe(200);
    const [before] = await db.select().from(subscriptions);
    const count = (await effectRows()).length;
    expect(
      (await deliver("customer.subscription.updated", subscription, "evt_old", 1700000010)).status,
    ).toBe(200);
    expect((await db.select().from(subscriptions))[0]).toEqual(before);
    expect(await effectRows()).toHaveLength(count);
    expect(effects.retrieve).toHaveBeenCalledOnce();
  });

  it("same-second subscriptions use current Stripe state rather than event-ID ordering or stale payloads", async () => {
    effects.retrieve.mockResolvedValueOnce({ ...subscription, cancel_at_period_end: true });
    expect((await deliver("customer.subscription.updated", subscription, "evt_z")).status).toBe(
      200,
    );
    await db
      .insert(plans)
      .values({ id: "plan-new", code: "new", name: "New", stripeYearlyPriceId: "price_new" });
    const current = {
      ...subscription,
      cancel_at_period_end: false,
      items: {
        data: [
          { ...subscription.items.data[0], plan: { interval: "year" }, price: { id: "price_new" } },
        ],
      },
    };
    effects.retrieve.mockResolvedValueOnce(current);
    expect(
      (
        await deliver(
          "customer.subscription.updated",
          { ...subscription, cancel_at_period_end: true },
          "evt_a",
        )
      ).status,
    ).toBe(200);
    expect((await db.select().from(subscriptions))[0]).toMatchObject({
      planId: "plan-new",
      billingCycle: "year",
      cancelAtPeriodEnd: false,
    });
  });

  it("a later creation snapshot cannot resurrect a provider-canceled subscription", async () => {
    effects.retrieve.mockResolvedValue(canceled);
    expect((await deliver("customer.subscription.deleted", canceled, "evt_delete")).status).toBe(
      200,
    );
    expect(
      (await deliver("customer.subscription.created", subscription, "evt_late", 1700000030)).status,
    ).toBe(200);
    expect((await db.select().from(subscriptions))[0].status).toBe("canceled");
    expect(await effectRows()).toHaveLength(0);
  });

  it("provider read failure preserves retryable work and succeeds after recovery", async () => {
    effects.retrieve.mockRejectedValueOnce(new Error("provider unavailable"));
    expect(
      (await deliver("customer.subscription.updated", subscription, "evt_provider_down")).status,
    ).toBe(503);
    expect((await receipt()).processedAt).toBeNull();
    expect(await db.select().from(subscriptions)).toHaveLength(0);
    expect((await db.select().from(billingResourceClaims))[0]).toMatchObject({
      claimToken: null,
      lastEventCreated: null,
    });
    await recoverBillingEvents();
    expect((await receipt()).processingState).toBe("completed");
    expect(await db.select().from(subscriptions)).toHaveLength(1);
  });

  it("missing plan is deferred and recovery reconciles once the prerequisite exists", async () => {
    effects.retrieve.mockResolvedValue({
      ...subscription,
      items: { data: [{ ...subscription.items.data[0], price: { id: "price_missing" } }] },
    });
    expect((await deliver("customer.subscription.created", subscription, "evt_plan")).status).toBe(
      503,
    );
    expect((await receipt()).processingState).toBe("deferred");
    await db.insert(plans).values({
      id: "plan-missing",
      code: "missing",
      name: "Missing",
      stripeMonthlyPriceId: "price_missing",
    });
    await recoverBillingEvents();
    expect((await db.select().from(subscriptions))[0].planId).toBe("plan-missing");
    expect((await receipt()).processingState).toBe("completed");
  });

  it("checkout and subscription creation share one resource claim and one local identity", async () => {
    let entered!: () => void, release!: (value: typeof subscription) => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    effects.retrieve.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const checkout = deliver(
      "checkout.session.completed",
      { subscription: subscription.id, metadata: subscription.metadata },
      "evt_checkout",
    );
    await ready;
    expect(
      (await deliver("customer.subscription.created", subscription, "evt_create")).status,
    ).toBe(503);
    release(subscription);
    expect((await checkout).status).toBe(200);
    await recoverBillingEvents();
    expect(await db.select().from(subscriptions)).toHaveLength(1);
    expect(await db.select().from(organizationCurrentSubscriptions)).toHaveLength(1);
    expect((await db.select().from(events)).every((x) => x.processingState === "completed")).toBe(
      true,
    );
  });

  it("expired resource ownership fences a stale different-event worker before its writes", async () => {
    let entered!: () => void, release!: (value: typeof subscription) => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    effects.retrieve.mockImplementationOnce(() => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const old = deliver("customer.subscription.updated", subscription, "evt_old", 1700000000);
    await ready;
    await expireClaim();
    effects.retrieve.mockResolvedValue({ ...subscription, cancel_at_period_end: false });
    expect(
      (await deliver("customer.subscription.updated", subscription, "evt_new", 1700000020)).status,
    ).toBe(200);
    release({ ...subscription, cancel_at_period_end: true });
    expect((await old).status).toBe(503);
    await recoverBillingEvents();
    expect((await db.select().from(subscriptions))[0].cancelAtPeriodEnd).toBe(false);
    expect(await db.select().from(subscriptions)).toHaveLength(1);
    expect((await db.select().from(events)).every((x) => x.processingState === "completed")).toBe(
      true,
    );
  });

  it("older subscriptions cannot replace the newer organization's current subscription", async () => {
    const newer = { ...subscription, id: "sub_new", start_date: 1700000100 };
    effects.retrieve.mockImplementation(async (id: string) =>
      id === "sub_new" ? newer : subscription,
    );
    expect((await deliver("customer.subscription.created", newer, "evt_new_sub")).status).toBe(200);
    const [current] = await db.select().from(organizationCurrentSubscriptions);
    expect(
      (
        await deliver(
          "checkout.session.completed",
          { subscription: subscription.id },
          "evt_old_checkout",
          1700000030,
        )
      ).status,
    ).toBe(200);
    expect((await db.select().from(organizationCurrentSubscriptions))[0].subscriptionId).toBe(
      current.subscriptionId,
    );
    expect(await db.select().from(subscriptions)).toHaveLength(2);
  });

  it("a deferred invoice can be retried through the admin processor after prerequisites arrive", async () => {
    expect((await deliver("invoice.paid", invoice, "evt_deferred_admin")).status).toBe(503);
    const row = await receipt();
    expect((await listBillingWebhookEvents()).data[0].processingState).toBe("deferred");
    await seedSubscription();
    expect(
      (
        await adminReplay(new NextRequest("https://app.example/admin", { method: "POST" }), {
          params: Promise.resolve({ id: row.id }),
        })
      ).status,
    ).toBe(200);
    expect((await receipt()).processingState).toBe("completed");
    expect(await db.select().from(invoices)).toHaveLength(1);
  });

  it("concurrent different subscriptions leave the newest one as the organization's current link", async () => {
    const newer = { ...subscription, id: "sub_newer", start_date: 1700000200 };
    effects.retrieve.mockImplementation(async (id: string) =>
      id === newer.id ? newer : subscription,
    );
    const results = await Promise.all([
      deliver("customer.subscription.created", subscription, "evt_sub_older"),
      deliver("customer.subscription.created", newer, "evt_sub_newer"),
    ]);
    expect(results.map((x) => x.status)).toEqual([200, 200]);
    const all = await db.select().from(subscriptions);
    const newest = all.find((x) => x.stripeSubscriptionId === newer.id);
    expect(all).toHaveLength(2);
    expect((await db.select().from(organizationCurrentSubscriptions))[0].subscriptionId).toBe(
      newest?.id,
    );
  });

  it("an older failure cannot overwrite newer unpaid metadata or add notification intents", async () => {
    await seedSubscription();
    expect(
      (
        await deliver(
          "invoice.payment_failed",
          { ...invoice, amount_due: 6200 },
          "evt_new_failure",
          1700000030,
        )
      ).status,
    ).toBe(200);
    const before = (await db.select().from(invoices))[0];
    const count = (await effectRows()).length;
    expect(
      (await deliver("invoice.payment_failed", invoice, "evt_old_failure", 1700000020)).status,
    ).toBe(200);
    expect((await db.select().from(invoices))[0]).toEqual(before);
    expect(await effectRows()).toHaveLength(count);
  });

  it("a late failure or repeated success after payment adds no misleading notification intents", async () => {
    await seedSubscription();
    expect((await deliver("invoice.paid", invoice, "evt_payment")).status).toBe(200);
    const count = (await effectRows()).length;
    expect(
      (
        await deliver(
          "invoice.payment_failed",
          { ...invoice, amount_paid: 0 },
          "evt_late_failure",
          1700000030,
        )
      ).status,
    ).toBe(200);
    expect((await deliver("invoice.paid", invoice, "evt_repeat_paid", 1700000040)).status).toBe(
      200,
    );
    expect((await db.select().from(invoices))[0].status).toBe("paid");
    expect(await effectRows()).toHaveLength(count);
  });
});
