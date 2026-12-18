import { afterEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pg-proxy";
import { plans } from "@/db/schemas/billing";
import {
  encryptStripePlanId,
  decryptStripePlanId,
  encryptLegacyStripePlanRow,
} from "@/lib/billing/stripe-plan-crypto.mjs";
import { validateStripePlanMapping } from "@/lib/billing/stripe-plan-mapping.mjs";

afterEach(() => vi.unstubAllEnvs());
const field = "stripe_monthly_price_id";
function key() {
  vi.stubEnv("STRIPE_PLAN_ENCRYPTION_KEY", "12".repeat(32));
}

describe("encrypted Stripe plan mappings", () => {
  it("validates destination products and prices before linking a new account", () => {
    const plan = {
      code: "starter",
      currency_code: "USD",
      monthly_price_cents: 2900,
      yearly_price_cents: 29000,
    };
    const product = {
      id: "prod_fixture",
      active: true,
      livemode: false,
      metadata: { planCode: "starter" },
    };
    const monthly = {
      id: "price_month",
      active: true,
      livemode: false,
      type: "recurring",
      billing_scheme: "per_unit",
      product: product.id,
      currency: "usd",
      unit_amount: 2900,
      recurring: { interval: "month", interval_count: 1 },
    };
    const yearly = {
      ...monthly,
      id: "price_year",
      unit_amount: 29000,
      recurring: { interval: "year", interval_count: 1 },
    };
    expect(() => validateStripePlanMapping(plan, product, monthly, yearly)).not.toThrow();
    for (const altered of [
      { ...monthly, unit_amount: 1 },
      { ...monthly, currency: "eur" },
      { ...monthly, product: "prod_other" },
      { ...monthly, livemode: true },
      { ...monthly, active: false },
      { ...monthly, recurring: { interval: "month", interval_count: 2 } },
    ])
      expect(() => validateStripePlanMapping(plan, product, altered, yearly)).toThrow();
    expect(() => validateStripePlanMapping(plan, product, monthly, null)).toThrow();
    expect(() =>
      validateStripePlanMapping(
        plan,
        { ...product, metadata: { planCode: "other" } },
        monthly,
        yearly,
      ),
    ).toThrow();
  });
  it("uses randomized authenticated encryption and decrypts both prices and products", () => {
    key();
    for (const [column, value] of [
      [field, "price_fixture"],
      ["stripe_product_id", "prod_fixture"],
      ["stripe_yearly_price_id", "price_year_fixture"],
    ]) {
      const ciphertext = encryptStripePlanId(value, column);
      expect(ciphertext).toMatch(/^cfstripe:v1:/);
      expect(ciphertext).not.toContain(value);
      expect(ciphertext).not.toBe(encryptStripePlanId(value, column));
      expect(decryptStripePlanId(ciphertext, column)).toBe(value);
    }
  });
  it("rejects wrong keys, tampering, truncation and moving ciphertext to another column", () => {
    key();
    const ciphertext = encryptStripePlanId("price_fixture", field);
    expect(() => decryptStripePlanId(ciphertext, "stripe_yearly_price_id")).toThrow(
      /decryption failed/,
    );
    expect(() => decryptStripePlanId(ciphertext.slice(0, -5), field)).toThrow(/decryption failed/);
    const parts = ciphertext.split(":");
    parts[3] = (parts[3][0] === "A" ? "B" : "A") + parts[3].slice(1);
    expect(() => decryptStripePlanId(parts.join(":"), field)).toThrow(/decryption failed/);
    vi.stubEnv("STRIPE_PLAN_ENCRYPTION_KEY", "34".repeat(32));
    expect(() => decryptStripePlanId(ciphertext, field)).toThrow(/decryption failed/);
  });
  it("fails closed on encrypted writes without a valid key, retaining legacy reads for rollout", () => {
    vi.stubEnv("STRIPE_PLAN_ENCRYPTION_KEY", "");
    expect(() => encryptStripePlanId("price_fixture", field)).toThrow(/STRIPE_PLAN_ENCRYPTION_KEY/);
    expect(decryptStripePlanId("price_legacy", field)).toBe("price_legacy");
    expect(encryptStripePlanId(null, field)).toBeNull();
    expect(() => decryptStripePlanId("cfstripe:v2:bad", field)).toThrow(/decryption failed/);
    expect(() => encryptStripePlanId("not_a_price", field)).toThrow(/Invalid Stripe/);
  });
  it("converts legacy rows idempotently and verifies encrypted rows with the actual key", () => {
    key();
    const converted = encryptLegacyStripePlanRow({
      stripe_product_id: "prod_fixture",
      stripe_monthly_price_id: "price_fixture",
      stripe_yearly_price_id: null,
    });
    expect(encryptLegacyStripePlanRow(converted)).toEqual(converted);
    expect(converted.stripe_yearly_price_id).toBeNull();
    vi.stubEnv("STRIPE_PLAN_ENCRYPTION_KEY", "34".repeat(32));
    expect(() => encryptLegacyStripePlanRow(converted)).toThrow(/decryption failed/);
  });
  it("encrypts actual Drizzle INSERT/UPDATE parameters and decrypts query results", async () => {
    key();
    const stored = encryptStripePlanId("price_fixture", field);
    const db = drizzle(async () => ({ rows: [[stored]] }));
    const insert = db
      .insert(plans)
      .values({
        id: "fixture",
        code: "fixture",
        name: "Fixture",
        stripeProductId: "prod_fixture",
        stripeMonthlyPriceId: "price_fixture",
      })
      .toSQL();
    expect(insert.params).not.toContain("prod_fixture");
    expect(insert.params).not.toContain("price_fixture");
    expect(
      insert.params.filter((p) => typeof p === "string" && p.startsWith("cfstripe:v1:")),
    ).toHaveLength(2);
    const update = db.update(plans).set({ stripeMonthlyPriceId: "price_replacement" }).toSQL();
    expect(decryptStripePlanId(update.params[0], field)).toBe("price_replacement");
    const [row] = await db.select({ monthly: plans.stripeMonthlyPriceId }).from(plans);
    expect(row.monthly).toBe("price_fixture");
    expect(new PgDialect().sqlToQuery(plans.stripeMonthlyPriceId.getSQL()).sql).toContain(
      "stripe_monthly_price_id",
    );
  });
});
