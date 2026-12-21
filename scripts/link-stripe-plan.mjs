import { neon } from "@neondatabase/serverless";
import Stripe from "stripe";
import { parseArgs } from "node:util";
import {
  stripePlanEncryptionKey,
  encryptStripePlanId,
  decryptStripePlanId,
} from "../lib/billing/stripe-plan-crypto.mjs";
import { validateStripePlanMapping } from "../lib/billing/stripe-plan-mapping.mjs";

class MappingError extends Error {}
const fail = (message) => {
  throw new MappingError(message);
};

async function main() {
  const { values } = parseArgs({
    options: {
      "database-host": { type: "string" },
      "database-name": { type: "string" },
      "stripe-account": { type: "string" },
      "plan-code": { type: "string" },
      product: { type: "string" },
      monthly: { type: "string" },
      yearly: { type: "string" },
      "replace-existing": { type: "boolean", default: false },
      apply: { type: "boolean", default: false },
    },
  });
  const connection = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;
  const target = new URL(connection);
  if (
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    target.host !== values["database-host"] ||
    decodeURIComponent(target.pathname.slice(1)) !== values["database-name"]
  )
    fail("Explicit database host/name must match the configured connection.");
  if (!/^acct_[A-Za-z0-9]+$/.test(values["stripe-account"] ?? "") || !values["plan-code"])
    fail("Supply --stripe-account and --plan-code explicitly.");
  stripePlanEncryptionKey();
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: "2026-02-25.clover" });
  const account = await stripe.accounts.retrieve();
  if (account.id !== values["stripe-account"])
    fail("Stripe account does not match the intended destination.");
  const sql = neon(connection);
  const [plan] = await sql`select * from plans where code=${values["plan-code"]} limit 1`;
  if (!plan) fail("Plan code was not found in the selected database.");
  const product = await stripe.products.retrieve(values.product);
  const monthly = values.monthly ? await stripe.prices.retrieve(values.monthly) : null;
  const yearly = values.yearly ? await stripe.prices.retrieve(values.yearly) : null;
  try {
    validateStripePlanMapping(plan, product, monthly, yearly);
  } catch (error) {
    fail(error.message);
  }
  const fields = {
    stripe_product_id: product.id,
    stripe_monthly_price_id: monthly?.id ?? null,
    stripe_yearly_price_id: yearly?.id ?? null,
  };
  const changed = Object.entries(fields).some(
    ([field, value]) => decryptStripePlanId(plan[field], field) !== value,
  );
  if (changed && plan.stripe_product_id) {
    if (!values["replace-existing"])
      fail("This plan already has a mapping. Review it before using --replace-existing.");
    const [linked] =
      await sql`select id from subscriptions where plan_id=${plan.id} and stripe_subscription_id is not null limit 1`;
    if (linked)
      fail(
        "Existing Stripe-linked subscriptions require a separate migration; no mapping was changed.",
      );
  }
  console.log(
    JSON.stringify({
      host: target.host,
      database: values["database-name"],
      planCode: plan.code,
      accountVerified: true,
      mappingChanged: changed,
      apply: values.apply,
    }),
  );
  if (!values.apply) return;
  const encrypted = Object.fromEntries(
    Object.entries(fields).map(([field, value]) => [field, encryptStripePlanId(value, field)]),
  );
  const result =
    await sql`update plans set stripe_product_id=${encrypted.stripe_product_id}, stripe_monthly_price_id=${encrypted.stripe_monthly_price_id}, stripe_yearly_price_id=${encrypted.stripe_yearly_price_id}, updated_at=now()
    where id=${plan.id} and stripe_product_id is not distinct from ${plan.stripe_product_id}
      and stripe_monthly_price_id is not distinct from ${plan.stripe_monthly_price_id}
      and stripe_yearly_price_id is not distinct from ${plan.stripe_yearly_price_id}
      and monthly_price_cents is not distinct from ${plan.monthly_price_cents}
      and yearly_price_cents is not distinct from ${plan.yearly_price_cents}
      and currency_code is not distinct from ${plan.currency_code}
      and (${!changed} or not exists (select 1 from subscriptions where plan_id=${plan.id} and stripe_subscription_id is not null))
    returning id`;
  if (result.length !== 1)
    fail(
      "Plan or subscriptions changed during verification. No mapping was updated; review and retry.",
    );
  console.log("Verified Stripe mapping saved as encrypted text.");
}
main().catch((error) => {
  console.error(
    error instanceof MappingError
      ? error.message
      : "Mapping stopped. Check flags, encryption key, database access and destination Stripe product/price IDs. No credentials or provider response were printed.",
  );
  process.exitCode = 1;
});
