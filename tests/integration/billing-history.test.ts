import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
const fixture = vi.hoisted(() => ({ org: "billing-a", list: vi.fn() }));
vi.mock("@/server/db/client", async () => ({ db: (await import("./transaction-harness")).db }));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({ organizationId: fixture.org }),
}));
vi.mock("@/server/third-party/stripe", () => ({ stripe: { invoices: { list: fixture.list } } }));
import { db, setup, reset, cleanup } from "./transaction-harness";
import { organizations } from "@/db/schemas/access";
import {
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
  invoices,
} from "@/db/schemas/billing";
import { getBillingContextForUser } from "@/server/billing";
beforeAll(setup);
afterAll(cleanup);
beforeEach(async () => {
  await reset();
  vi.clearAllMocks();
  fixture.org = "billing-a";
  await db
    .insert(plans)
    .values({ id: "billing-plan", code: "professional", name: "Billing fixture" });
  for (const suffix of ["a", "b"]) {
    await db
      .insert(organizations)
      .values({ id: `billing-${suffix}`, name: suffix, slug: `billing-${suffix}` });
    await db.insert(subscriptions).values({
      id: `local-sub-${suffix}`,
      organizationId: `billing-${suffix}`,
      planId: "billing-plan",
      status: "active",
      stripeCustomerId: `cus_${suffix}`,
      stripeSubscriptionId: `sub_${suffix}`,
    });
    await db.insert(organizationCurrentSubscriptions).values({
      id: `pointer-${suffix}`,
      organizationId: `billing-${suffix}`,
      subscriptionId: `local-sub-${suffix}`,
    });
    await db.insert(invoices).values({
      id: `local-invoice-${suffix}`,
      organizationId: `billing-${suffix}`,
      subscriptionId: `local-sub-${suffix}`,
      isManual: false,
      externalInvoiceId: `in_stored_${suffix}`,
      status: "paid",
      number: `BILL-${suffix}`,
      amountDueCents: 100,
      amountPaidCents: 100,
      currencyCode: "USD",
    });
  }
  fixture.list.mockImplementation(async ({ customer }) => ({
    data: [
      {
        id: `in_${customer}`,
        customer,
        parent: {
          subscription_details: { subscription: customer === "cus_a" ? "sub_a" : "sub_b" },
        },
        created: 1700000000,
        status: "paid",
        amount_due: 100,
        amount_paid: 100,
        currency: "usd",
        status_transitions: { paid_at: 1700000000 },
      },
    ],
    has_more: false,
  }));
});
describe("CF-105 billing service on actual PostgreSQL", () => {
  it("takes provider bindings only from the selected tenant", async () => {
    const a = await getBillingContextForUser("actor");
    expect(a?.invoices.map((x) => x.id)).toEqual(["in_cus_a"]);
    expect(fixture.list.mock.calls[0][0]).toMatchObject({
      customer: "cus_a",
      subscription: "sub_a",
    });
    expect(a?.invoiceHistory.totalIsExact).toBe(true);
    fixture.org = "billing-b";
    const b = await getBillingContextForUser("actor");
    expect(b?.invoices.map((x) => x.id)).toEqual(["in_cus_b"]);
    expect(fixture.list.mock.calls[1][0]).toMatchObject({
      customer: "cus_b",
      subscription: "sub_b",
    });
  });
  it("falls back to scoped stored invoices and labels their coverage after provider failure", async () => {
    fixture.list.mockRejectedValue(new Error("provider private response"));
    const result = await getBillingContextForUser("actor", { status: "paid" });
    expect(result?.invoices.map((x) => x.id)).toEqual(["local-invoice-a"]);
    expect(result?.invoicePagination.total).toBe(1);
    expect(result?.invoiceHistory).toMatchObject({
      source: "database",
      coverage: "partial",
      totalIsExact: false,
      limitations: ["provider_unavailable"],
    });
  });
  it("does not contact Stripe when the selected tenant has no linked mapping", async () => {
    await db
      .update(subscriptions)
      .set({ stripeCustomerId: null, stripeSubscriptionId: null })
      .where(eq(subscriptions.organizationId, "billing-a"));
    const result = await getBillingContextForUser("actor");
    expect(fixture.list).not.toHaveBeenCalled();
    expect(result?.invoices.map((x) => x.id)).toEqual(["local-invoice-a"]);
    expect(result?.invoiceHistory.limitations).toContain("unlinked");
  });
  it("reports a truncated subscription mapping rather than certifying full history", async () => {
    await db.insert(subscriptions).values(
      Array.from({ length: 101 }, (_, i) => ({
        id: `extra-${i}`,
        organizationId: "billing-a",
        planId: "billing-plan",
        status: "canceled",
        stripeCustomerId: "cus_a",
        stripeSubscriptionId: `sub_extra_${i}`,
      })),
    );
    fixture.list.mockResolvedValue({ data: [], has_more: false });
    const result = await getBillingContextForUser("actor");
    expect(result?.invoiceHistory.totalIsExact).toBe(false);
    expect(result?.invoiceHistory.limitations).toContain("mapping_limit");
    expect(fixture.list).toHaveBeenCalledTimes(1);
  });
});
