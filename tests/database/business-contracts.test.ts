import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import {
  organizations,
  organizationMemberships,
  roles,
  apiKeys,
  clients,
  invoices,
} from "@/db/schema";
import { runWithWorkspaceActor } from "@/server/auth/workspace-scope";
import { validateApiKey, markApiKeyUsed } from "@/server/auth/api-key-auth";
import {
  createInvoiceForUser,
  markInvoiceSentForUser,
  markInvoicePaidForUser,
  updateInvoiceForUser,
} from "@/server/invoices";
import { databaseInvoiceLifecycleError } from "@/server/invoices/lifecycle";
import type Stripe from "stripe";
import {
  plans,
  subscriptions,
  billingWebhookEvents,
  billingEventEffects,
} from "@/db/schemas/billing";
import { receiveBillingEvent } from "@/server/billing/event-processor";
const actor = randomUUID(),
  org = randomUUID(),
  clientId = randomUUID(),
  keyId = randomUUID();
const raw = "cf_fixture_known_key";
const hash = "b9d77456a2aee49a2eab36b9f1f86de16fd57bb92ee1b8da6016a7368b5fdd6d";
const asOwner = <T>(operation: () => Promise<T>) =>
  runWithWorkspaceActor({ userId: actor, organizationId: org }, operation);
beforeAll(async () => {
  const role = randomUUID();
  await db.batch([
    db.insert(user).values({ id: actor, name: "CF085 owner", email: `${actor}@example.invalid` }),
    db
      .insert(organizations)
      .values({ id: org, name: "CF085 workspace", slug: org, currencyCode: "USD" }),
    db.insert(roles).values({ id: role, key: "owner", scope: "organization", name: "Owner" }),
    db.insert(organizationMemberships).values({
      id: randomUUID(),
      organizationId: org,
      userId: actor,
      roleId: role,
      status: "active",
    }),
    db
      .insert(clients)
      .values({ id: clientId, organizationId: org, name: "Fixture client", status: "active" }),
    db.insert(apiKeys).values({
      id: keyId,
      organizationId: org,
      name: "Fixture credential",
      keyHash: hash,
      keyPrefix: "cf_fixture",
    }),
  ]);
});
beforeEach(async () => {
  await db
    .update(apiKeys)
    .set({ revokedAt: null, expiresAt: null, lastUsedAt: null })
    .where(eq(apiKeys.id, keyId));
});
describe("CF-085 actual API-key credential service", () => {
  it("authenticates the known credential through its real hash lookup", async () => {
    expect(await validateApiKey(raw)).toEqual({ keyId, organizationId: org });
    expect(await validateApiKey(raw + "wrong")).toBeNull();
    expect((await db.select().from(apiKeys).where(eq(apiKeys.id, keyId)))[0].lastUsedAt).toBeNull();
  });
  it("rejects revoked credentials at the real SQL predicate", async () => {
    await db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.id, keyId));
    expect(await validateApiKey(raw)).toBeNull();
    await markApiKeyUsed({ keyId, organizationId: org });
    expect((await db.select().from(apiKeys).where(eq(apiKeys.id, keyId)))[0].lastUsedAt).toBeNull();
  });
  it("rejects expired credentials and accepts a future expiry", async () => {
    await db
      .update(apiKeys)
      .set({ expiresAt: new Date("2000-01-01") })
      .where(eq(apiKeys.id, keyId));
    expect(await validateApiKey(raw)).toBeNull();
    await db
      .update(apiKeys)
      .set({ expiresAt: new Date("2099-01-01") })
      .where(eq(apiKeys.id, keyId));
    expect(await validateApiKey(raw)).toEqual({ keyId, organizationId: org });
  });
  it("records accepted use only for the owning tenant", async () => {
    await markApiKeyUsed({ keyId, organizationId: "wrong-tenant" });
    expect((await db.select().from(apiKeys).where(eq(apiKeys.id, keyId)))[0].lastUsedAt).toBeNull();
    await markApiKeyUsed({ keyId, organizationId: org });
    expect(
      (await db.select().from(apiKeys).where(eq(apiKeys.id, keyId)))[0].lastUsedAt,
    ).toBeInstanceOf(Date);
  });
});
describe("CF-085 actual invoice service contracts", () => {
  it("creates rounded persisted invoices and allocates sequential numbers through the real service", async () => {
    const input = {
      clientId,
      title: "Fractional work",
      lineItems: [
        { description: "Half cent", quantity: 0.5, unitPriceCents: 1 },
        { description: "Half cent", quantity: 0.5, unitPriceCents: 1 },
      ],
    };
    const first = await asOwner(() => createInvoiceForUser(actor, input));
    const second = await asOwner(() => createInvoiceForUser(actor, input));
    expect(
      (await db.select().from(invoices).where(eq(invoices.id, first.invoiceId)))[0],
    ).toMatchObject({
      number: "INV-0001",
      status: "draft",
      amountDueCents: 2,
      amountPaidCents: 0,
      subtotalCents: 2,
    });
    expect(
      (await db.select().from(invoices).where(eq(invoices.id, second.invoiceId)))[0].number,
    ).toBe("INV-0002");
  });
  it("issues and settles an invoice while rejecting issued edits and reopening a paid invoice", async () => {
    const { invoiceId } = await asOwner(() =>
      createInvoiceForUser(actor, {
        clientId,
        title: "Lifecycle",
        lineItems: [{ description: "Work", quantity: 1, unitPriceCents: 1500 }],
      }),
    );
    await asOwner(() => markInvoiceSentForUser(actor, invoiceId));
    let failure: unknown;
    try {
      await asOwner(() => updateInvoiceForUser(actor, invoiceId, { title: "Forbidden edit" }));
    } catch (error) {
      failure = error;
    }
    expect(databaseInvoiceLifecycleError(failure) ?? failure).toMatchObject({ status: 409 });
    await asOwner(() => markInvoicePaidForUser(actor, invoiceId));
    failure = undefined;
    try {
      await asOwner(() => markInvoiceSentForUser(actor, invoiceId));
    } catch (error) {
      failure = error;
    }
    expect(databaseInvoiceLifecycleError(failure) ?? failure).toMatchObject({ status: 409 });
    const [row] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
    expect(row).toMatchObject({
      title: "Lifecycle",
      status: "paid",
      amountDueCents: 1500,
      amountPaidCents: 1500,
    });
    expect(row.sentAt).toBeInstanceOf(Date);
    expect(row.paidAt).toBeInstanceOf(Date);
  });
});

describe("CF-085 actual billing processor", () => {
  it("persists a payment failure and pending effects once across event replay", async () => {
    const planId = randomUUID(),
      subscriptionId = randomUUID(),
      externalSubscription = `sub_${randomUUID()}`;
    const eventId = `evt_${randomUUID()}`,
      externalInvoice = `in_${randomUUID()}`;
    await db.batch([
      db.insert(plans).values({ id: planId, code: "professional", name: "Fixture professional" }),
      db.insert(subscriptions).values({
        id: subscriptionId,
        organizationId: org,
        planId,
        status: "active",
        stripeSubscriptionId: externalSubscription,
      }),
    ]);
    const event = {
      id: eventId,
      type: "invoice.payment_failed",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: externalInvoice,
          object: "invoice",
          subscription: externalSubscription,
          number: "INV-CF085-provider",
          currency: "usd",
          amount_due: 1234,
          amount_paid: 0,
        },
      },
    } as unknown as Stripe.Event;
    const first = await receiveBillingEvent(event);
    expect(first.state).toBe("completed");
    const [invoice] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.externalInvoiceId, externalInvoice));
    expect(invoice).toMatchObject({
      organizationId: org,
      subscriptionId,
      status: "payment_failed",
      amountDueCents: 1234,
      amountPaidCents: 0,
      isManual: false,
    });
    const effects = await db
      .select()
      .from(billingEventEffects)
      .where(eq(billingEventEffects.eventRowId, first.rowId!));
    expect(effects.length).toBeGreaterThan(0);
    expect(effects.every((effect) => effect.state === "pending")).toBe(true);
    expect((await receiveBillingEvent(event)).state).toBe("already_completed");
    expect(
      await db.select().from(billingWebhookEvents).where(eq(billingWebhookEvents.eventId, eventId)),
    ).toHaveLength(1);
    expect(
      await db.select().from(invoices).where(eq(invoices.externalInvoiceId, externalInvoice)),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(billingEventEffects)
        .where(eq(billingEventEffects.eventRowId, first.rowId!)),
    ).toHaveLength(effects.length);
    // Intents remain pending: this test never invokes an email/provider dispatch.
  });
});
