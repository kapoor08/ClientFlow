import "server-only";
import type Stripe from "stripe";
import { and, eq, sql } from "drizzle-orm";
import { billingResourceClaims as resources } from "@/db/schema";
import { db } from "@/server/db/client";

export class DeferredBillingEvent extends Error {
  constructor() {
    super("Billing prerequisite or resource ownership is unavailable.");
  }
}

function id(value: unknown): string | undefined {
  return typeof value === "string"
    ? value
    : value && typeof value === "object" && "id" in value && typeof value.id === "string"
      ? value.id
      : undefined;
}
export function billingResourceKey(event: Stripe.Event): string | undefined {
  const object = event.data.object as unknown as Record<string, unknown>;
  let key: string | undefined;
  switch (event.type) {
    case "checkout.session.completed":
      key = id(object.subscription);
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      key = id(object.id);
      break;
    case "invoice.paid":
    case "invoice.payment_failed": {
      const invoice = id(object.id);
      if (!invoice) throw new Error("Invalid invoice identity.");
      return `stripe:invoice:payment:${invoice}`;
    }
    case "charge.refunded": {
      const invoice = id(object.invoice);
      // Charges without an invoice are explicitly outside subscription billing.
      return invoice ? `stripe:invoice:refund:${invoice}` : undefined;
    }
    default:
      return undefined;
  }
  if (!key) throw new Error("Invalid subscription identity.");
  return `stripe:subscription:${key}`;
}

export async function claimBillingResource(key: string, token: string) {
  const [owned] = await db
    .insert(resources)
    .values({
      resourceKey: key,
      claimToken: token,
      leaseExpiresAt: sql`clock_timestamp() + interval '5 minutes'`,
    })
    .onConflictDoUpdate({
      target: resources.resourceKey,
      set: { claimToken: token, leaseExpiresAt: sql`clock_timestamp() + interval '5 minutes'` },
      setWhere: sql`${resources.claimToken} is null or ${resources.leaseExpiresAt} <= clock_timestamp()`,
    })
    .returning({ lastEventCreated: resources.lastEventCreated });
  if (!owned) throw new DeferredBillingEvent();
  return owned;
}
export function resourceOwnership(key: string, token: string) {
  return and(eq(resources.resourceKey, key), eq(resources.claimToken, token));
}
export async function releaseBillingResource(key: string, token: string) {
  await db
    .update(resources)
    .set({ claimToken: null, leaseExpiresAt: null })
    .where(resourceOwnership(key, token));
}
