import { describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ catalog: vi.fn() }));
vi.mock("@/server/db/client", () => ({ db: { select: () => ({ from: mocks.catalog }) } }));
vi.mock("@/db/schema", () => ({
  plans: { id: "id", code: "code", stripeMonthlyPriceId: "monthly", stripeYearlyPriceId: "yearly" },
}));
import { findPlanByStripePriceId } from "@/server/billing/plan-price-lookup";

describe("webhook lookup of encrypted catalog mappings", () => {
  it("matches either decrypted interval, including a retired plan", async () => {
    const plan = {
      id: "retired",
      code: "former",
      monthly: "price_old_month",
      yearly: "price_old_year",
    };
    mocks.catalog.mockResolvedValue([plan]);
    expect(await findPlanByStripePriceId("price_old_month")).toEqual(plan);
    expect(await findPlanByStripePriceId("price_old_year")).toEqual(plan);
    expect(await findPlanByStripePriceId("price_unregistered")).toBeUndefined();
  });
  it("does not swallow decryption or database errors", async () => {
    mocks.catalog.mockRejectedValue(new Error("Stripe plan ID decryption failed"));
    await expect(findPlanByStripePriceId("price_fixture")).rejects.toThrow(/decryption failed/);
  });
});
