// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/server/third-party/stripe", () => ({ stripe: { invoices: { list: mocks.list } } }));
import { loadStripeInvoiceWindow } from "@/server/billing/invoice-history";
import {
  BILLING_HISTORY_MAX_REQUESTS,
  BILLING_HISTORY_TIME_BUDGET_MS,
} from "@/config/billing-history";
const rows = [{ stripeCustomerId: "cus_a", stripeSubscriptionId: "sub_a" }];
const invoice = (id = "in_a", change: Record<string, unknown> = {}) =>
  ({
    id,
    customer: "cus_a",
    parent: { subscription_details: { subscription: "sub_a" } },
    created: 1700000000,
    status: "paid",
    amount_due: 100,
    amount_paid: 100,
    currency: "usd",
    status_transitions: { paid_at: 1700000001 },
    ...change,
  }) as unknown as Stripe.Invoice;
beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.useRealTimers());
describe("CF-105 bounded Stripe history", () => {
  it.each([
    { dateFrom: new Date("2099-01-01T00:00:00Z") },
    {
      dateFrom: new Date("2020-01-01T00:00:00.500Z"),
      dateTo: new Date("2020-01-01T00:00:00.900Z"),
    },
  ])("returns an exact empty result for an empty provider-precision interval %j", async (input) => {
    const result = await loadStripeInvoiceWindow(rows, input);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(result.invoices).toEqual([]);
    expect(result.history.totalIsExact).toBe(true);
    expect(result.pagination?.total).toBe(0);
  });
  it.each([1, 50, 10001])("bounds huge history for numeric page %s", async (page) => {
    let offset = 0;
    mocks.list.mockImplementation(async () => ({
      data: Array.from({ length: 100 }, () => invoice(`in_${String(offset++).padStart(6, "0")}`)),
      has_more: true,
    }));
    const result = await loadStripeInvoiceWindow(rows, { page, pageSize: 1 });
    expect(mocks.list).toHaveBeenCalledTimes(BILLING_HISTORY_MAX_REQUESTS);
    expect(result.history).toMatchObject({
      requests: 5,
      scanned: 500,
      totalIsExact: false,
      coverage: "partial",
      limitations: ["scan_limit"],
    });
    expect(result.pagination?.total).toBe(500);
    expect(result.invoices!.length).toBeLessThanOrEqual(1);
    for (const [, options] of mocks.list.mock.calls)
      expect(options).toMatchObject({ maxNetworkRetries: 0, timeout: expect.any(Number) });
  });
  it.each([{ data: [] }, { data: [invoice()] }])(
    "stops empty or repeating cursors",
    async ({ data }) => {
      mocks.list.mockResolvedValue({ data, has_more: true });
      const result = await loadStripeInvoiceWindow(rows, {});
      expect(mocks.list.mock.calls.length).toBeLessThanOrEqual(2);
      expect(result.history.limitations).toContain("cursor_stalled");
      expect(result.history.totalIsExact).toBe(false);
      expect(result.invoices!.length).toBe(data.length);
    },
  );
  it("uses one shared request budget across customers, visiting each round-robin", async () => {
    mocks.list.mockImplementation(async ({ customer }) => ({
      data: [
        invoice(`in_${customer}`, {
          customer,
          parent: {
            subscription_details: { subscription: customer === "cus_a" ? "sub_a" : "sub_b" },
          },
        }),
      ],
      has_more: true,
    }));
    const result = await loadStripeInvoiceWindow(
      [...rows, { stripeCustomerId: "cus_b", stripeSubscriptionId: "sub_b" }],
      {},
    );
    expect(mocks.list.mock.calls.map(([p]) => p.customer).slice(0, 2)).toEqual(["cus_a", "cus_b"]);
    expect(mocks.list.mock.calls.length).toBeLessThanOrEqual(5);
    expect(result.history.totalIsExact).toBe(false);
  });
  it("does not multiply the request budget by the customer count", async () => {
    mocks.list.mockImplementation(async () => ({ data: [], has_more: false }));
    const result = await loadStripeInvoiceWindow(
      Array.from({ length: 8 }, (_, i) => ({
        stripeCustomerId: `cus_${i}`,
        stripeSubscriptionId: `sub_${i}`,
      })),
      {},
    );
    expect(mocks.list).toHaveBeenCalledTimes(5);
    expect(result.history.limitations).toContain("scan_limit");
  });
  it("bounds mapping inspection and marks incomplete mappings", async () => {
    mocks.list.mockResolvedValue({ data: [], has_more: false });
    const result = await loadStripeInvoiceWindow(
      Array.from({ length: 1000 }, () => rows[0]),
      {},
    );
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(result.history.limitations).toContain("mapping_limit");
  });
  it.each([
    { bindings: [] },
    { bindings: [{ stripeCustomerId: null, stripeSubscriptionId: null }] },
    { bindings: [{ stripeCustomerId: "cus_a", stripeSubscriptionId: null }] },
  ])("skips unlinked history %j", async ({ bindings }) => {
    const result = await loadStripeInvoiceWindow(bindings, {});
    expect(mocks.list).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      invoices: null,
      history: { source: "database", coverage: "partial", totalIsExact: false },
    });
    expect(result.history.limitations).toContain("unlinked");
  });
  it("does not certify complete coverage when only some mappings are usable", async () => {
    mocks.list.mockResolvedValue({ data: [], has_more: false });
    const result = await loadStripeInvoiceWindow(
      [...rows, { stripeCustomerId: "cus_b", stripeSubscriptionId: null }],
      {},
    );
    expect(result.history.totalIsExact).toBe(false);
    expect(result.history.limitations).toContain("unlinked");
  });
  it("identifies first-request failure as database fallback, without exposing the error", async () => {
    mocks.list.mockRejectedValue(new Error("private Stripe response"));
    const result = await loadStripeInvoiceWindow(rows, {});
    expect(result).toMatchObject({
      invoices: null,
      history: { source: "database", totalIsExact: false, limitations: ["provider_unavailable"] },
    });
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it("retains valid observed invoices when a later request fails", async () => {
    mocks.list
      .mockResolvedValueOnce({ data: [invoice()], has_more: true })
      .mockRejectedValueOnce(new Error("timeout"));
    const result = await loadStripeInvoiceWindow(rows, {});
    expect(result.invoices?.map((x) => x.id)).toEqual(["in_a"]);
    expect(result.history.source).toBe("stripe");
    expect(result.history.totalIsExact).toBe(false);
  });
  it("stops at the elapsed-time budget and caps each SDK timeout to remaining time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T00:00:00Z"));
    let calls = 0;
    mocks.list.mockImplementation(async () => {
      calls++;
      vi.setSystemTime(Date.now() + (calls === 1 ? 9800 : 300));
      return { data: [invoice(`in_${calls}`)], has_more: true };
    });
    const result = await loadStripeInvoiceWindow(rows, {});
    expect(mocks.list).toHaveBeenCalledTimes(2);
    expect(mocks.list.mock.calls[1][1].timeout).toBe(200);
    expect(result.history.limitations).toContain("time_limit");
    expect(BILLING_HISTORY_TIME_BUDGET_MS).toBe(10000);
  });
  it("checks customer/subscription pairs even when both subscriptions are locally known", async () => {
    mocks.list.mockImplementation(async ({ customer }) => ({
      data:
        customer === "cus_a"
          ? [
              invoice("in_foreign_customer", { customer: "cus_other" }),
              invoice("in_foreign_sub", {
                parent: { subscription_details: { subscription: "sub_other" } },
              }),
              invoice("in_cross_pair", {
                parent: { subscription_details: { subscription: "sub_b" } },
              }),
              invoice(),
            ]
          : [],
      has_more: false,
    }));
    const result = await loadStripeInvoiceWindow(
      [...rows, { stripeCustomerId: "cus_b", stripeSubscriptionId: "sub_b" }],
      {},
    );
    expect(result.invoices?.map((x) => x.id)).toEqual(["in_a"]);
    expect(mocks.list.mock.calls[0][0]).toMatchObject({ customer: "cus_a", subscription: "sub_a" });
  });
  it("pushes filters upstream and enforces them again on returned rows", async () => {
    mocks.list.mockResolvedValue({
      data: [
        invoice(),
        invoice("wrong_status", { status: "open" }),
        invoice("too_old", { created: 1600000000 }),
        invoice("too_new", { created: 1800000000 }),
      ],
      has_more: false,
    });
    const result = await loadStripeInvoiceWindow(rows, {
      status: "paid",
      dateFrom: new Date(1699999999000),
      dateTo: new Date(1700000001000),
    });
    expect(mocks.list.mock.calls[0][0]).toMatchObject({
      status: "paid",
      created: { gte: 1699999999, lte: 1700000001 },
    });
    expect(result.invoices?.map((x) => x.id)).toEqual(["in_a"]);
    expect(result.history.totalIsExact).toBe(true);
  });
  it.each([
    { parent: { subscription_details: { subscription: { id: "sub_a" } } } },
    { parent: { subscription_item: { subscription: "sub_a" } } },
    { parent: null, subscription: "sub_a" },
  ])("supports provider subscription reference shape %j", async (change) => {
    mocks.list.mockResolvedValue({ data: [invoice("in_a", change)], has_more: false });
    expect((await loadStripeInvoiceWindow(rows, {})).invoices).toHaveLength(1);
  });
  it("deduplicates and sorts timestamp ties before slicing the finite window", async () => {
    mocks.list
      .mockResolvedValueOnce({ data: [invoice("in_b"), invoice("in_a")], has_more: true })
      .mockResolvedValueOnce({ data: [invoice("in_c"), invoice("in_a")], has_more: false });
    const result = await loadStripeInvoiceWindow(rows, { page: 2, pageSize: 1 });
    expect(result.invoices?.map((x) => x.id)).toEqual(["in_b"]);
    expect(result.pagination?.total).toBe(3);
    expect(result.history.totalIsExact).toBe(true);
  });
  it.each([
    { page: 0 },
    { pageSize: 10000 },
    { status: "unknown" },
    { dateFrom: new Date("invalid") },
    { dateFrom: new Date(2000), dateTo: new Date(1000) },
  ])("rejects invalid filters/pagination before provider work %j", async (input) => {
    await expect(loadStripeInvoiceWindow(rows, input)).rejects.toThrow();
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("rejects oversized provider pages without accumulating them", async () => {
    mocks.list.mockResolvedValue({
      data: Array.from({ length: 101 }, () => invoice()),
      has_more: true,
    });
    const result = await loadStripeInvoiceWindow(rows, {});
    expect(result.history.limitations).toContain("invalid_response");
    expect(result.history.scanned).toBe(0);
    expect(result.invoices).toBeNull();
  });
});
