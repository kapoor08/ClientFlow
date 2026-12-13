import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  organizations,
  clients,
  domainEvents,
  domainDeliveries,
  apiIdempotencyKeys,
} from "@/db/schema";
import {
  claimIdempotencyKey,
  commitIdempotentMutation,
  releaseIdempotencyClaim,
} from "@/server/api/idempotency";
import {
  createIdempotencyFingerprint,
  V1_CREATE_OPERATIONS,
} from "@/server/api/idempotency-fingerprint";
import {
  claimDomainDelivery,
  drainDomainOutbox,
  finishDomainDelivery,
  type DomainDelivery,
} from "@/server/outbox/worker";
import { PermanentDeliveryError } from "@/server/outbox/dispatch";

let org: string, other: string;
beforeEach(async () => {
  // The runner owns this entire disposable DB and runs files serially. The
  // worker polls globally, so isolate it from jobs left by other fixture files.
  await db.delete(domainDeliveries);
  org = randomUUID();
  other = randomUUID();
  await db.insert(organizations).values([
    { id: org, slug: org, name: "Recovery A" },
    { id: other, slug: other, name: "Recovery B" },
  ]);
});
afterEach(async () => {
  // Retained audit rows deliberately restrict organization deletion. The owning
  // runner drops this entire disposable DB; clear only this case's queue here
  // so the global worker cannot consume jobs from an earlier case.
  await db.delete(domainDeliveries).where(inArray(domainDeliveries.organizationId, [org, other]));
});
const fingerprint = () =>
  createIdempotencyFingerprint(V1_CREATE_OPERATIONS.clients, '{"name":"Recovery"}');
async function claimed(key = "key") {
  const result = await claimIdempotencyKey(org, key, fingerprint());
  if (result.kind !== "claimed") throw new Error("Expected a new owned claim.");
  return result.claim;
}
async function delivery(attempts = 0) {
  const id = randomUUID(),
    eventId = randomUUID();
  await db.insert(domainEvents).values({
    id: eventId,
    organizationId: org,
    entityType: "fixture",
    entityId: id,
    eventType: "fixture.changed",
    version: 1,
    payload: {},
  });
  await db.insert(domainDeliveries).values({
    id,
    eventId,
    organizationId: org,
    kind: "webhook",
    destinationId: "controlled-provider",
    attempts,
  });
  return id;
}
async function row(id: string) {
  const [value] = await db.select().from(domainDeliveries).where(eq(domainDeliveries.id, id));
  return value;
}
describe("CF-089 migrated PostgreSQL recovery contracts", () => {
  it("concurrent idempotency contenders have one winner and recover its committed response", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => claimIdempotencyKey(org, "concurrent", fingerprint())),
    );
    const winners = results.flatMap((result) =>
      result.status === "fulfilled" && result.value.kind === "claimed" ? [result.value.claim] : [],
    );
    expect(winners).toHaveLength(1);
    const losers = results.filter((result) => result.status === "rejected");
    expect(losers).toHaveLength(7);
    for (const loser of losers)
      if (loser.status === "rejected")
        expect(loser.reason).toMatchObject({ status: 409, code: "IDEMPOTENCY_IN_PROGRESS" });
    const id = randomUUID();
    await commitIdempotentMutation(
      winners[0],
      db.insert(clients).values({ id, organizationId: org, name: "Recovery", status: "active" }),
      { status: 201, body: { id } },
    );
    // The caller may lose/ignore the acknowledgement. Replay reads durable SQL.
    expect(await claimIdempotencyKey(org, "concurrent", fingerprint())).toEqual({
      kind: "cached",
      status: 201,
      body: { id },
    });
    expect(await db.select().from(clients).where(eq(clients.id, id))).toHaveLength(1);
    expect(await claimIdempotencyKey(other, "concurrent", fingerprint())).toMatchObject({
      kind: "claimed",
    });
  });
  it("failed atomic mutation retains a pending claim; stale lease generations cannot write or release a successor", async () => {
    const old = await claimed();
    const id = randomUUID();
    await expect(
      commitIdempotentMutation(
        old,
        db
          .insert(clients)
          .values({ id, organizationId: "missing-tenant", name: "Invalid", status: "active" }),
        { status: 201, body: { id } },
      ),
    ).rejects.toThrow();
    const [pending] = await db
      .select()
      .from(apiIdempotencyKeys)
      .where(eq(apiIdempotencyKeys.id, old.id));
    expect(pending.responseCode).toBeNull();
    expect(await db.select().from(clients).where(eq(clients.id, id))).toHaveLength(0);
    await db
      .update(apiIdempotencyKeys)
      .set({ expiresAt: sql`clock_timestamp()-interval '1 second'` })
      .where(eq(apiIdempotencyKeys.id, old.id));
    const replacement = await claimed();
    expect(replacement.id).not.toBe(old.id);
    await releaseIdempotencyClaim(old);
    await expect(
      commitIdempotentMutation(
        old,
        db.insert(clients).values({ id, organizationId: org, name: "Stale", status: "active" }),
        { status: 201, body: { id } },
      ),
    ).rejects.toThrow();
    expect(await db.select().from(clients).where(eq(clients.id, id))).toHaveLength(0);
    await commitIdempotentMutation(
      replacement,
      db.insert(clients).values({ id, organizationId: org, name: "Successor", status: "active" }),
      { status: 201, body: { id } },
    );
    expect(await claimIdempotencyKey(org, "key", fingerprint())).toMatchObject({
      kind: "cached",
      body: { id },
    });
  });
  it("concurrent outbox workers cannot claim the same live lease twice", async () => {
    const id = await delivery();
    const results = await Promise.all(Array.from({ length: 8 }, () => claimDomainDelivery()));
    const winners = results.filter((result): result is DomainDelivery => Boolean(result));
    expect(winners).toHaveLength(1);
    expect(winners[0]).toMatchObject({ id, attempts: 1 });
    expect(await finishDomainDelivery(winners[0], "delivered")).toBe(true);
    expect((await row(id)).state).toBe("delivered");
  });
  it("ambiguous provider outcomes retry with stable delivery identity and a new lease", async () => {
    const id = await delivery();
    const invocations: DomainDelivery[] = [];
    expect(
      await drainDomainOutbox(1, async (job) => {
        invocations.push(job);
        throw new Error("Provider outcome unknown");
      }),
    ).toMatchObject({ failed: 1, delivered: 0 });
    expect(await row(id)).toMatchObject({
      state: "pending",
      attempts: 1,
      lastError: "Delivery failed; retry scheduled.",
    });
    await db
      .update(domainDeliveries)
      .set({ availableAt: sql`clock_timestamp()-interval '1 second'` })
      .where(eq(domainDeliveries.id, id));
    expect(
      await drainDomainOutbox(1, async (job) => {
        invocations.push(job);
        return "delivered";
      }),
    ).toMatchObject({ delivered: 1, failed: 0 });
    expect(invocations.map((job) => job.id)).toEqual([id, id]);
    expect(invocations[1].claimToken).not.toBe(invocations[0].claimToken);
    expect(await row(id)).toMatchObject({ state: "delivered", attempts: 2, claimToken: null });
    // Two adapter invocations are observed. This does not prove provider deduplication.
  });
  it("expired outbox workers cannot acknowledge a replacement worker's lease", async () => {
    const id = await delivery();
    const old = await claimDomainDelivery();
    expect(old?.id).toBe(id);
    await db
      .update(domainDeliveries)
      .set({ leaseExpiresAt: sql`clock_timestamp()-interval '1 second'` })
      .where(eq(domainDeliveries.id, id));
    const replacement = await claimDomainDelivery();
    expect(replacement?.claimToken).not.toBe(old?.claimToken);
    expect(await finishDomainDelivery(old!, "delivered")).toBe(false);
    expect(await finishDomainDelivery(replacement!, "delivered")).toBe(true);
  });
  it("permanent rejection and exhausted retry budgets persist operator-review states", async () => {
    const id = await delivery();
    expect(
      await drainDomainOutbox(1, async () => {
        throw new PermanentDeliveryError("rejected");
      }),
    ).toMatchObject({ failed: 1 });
    expect(await row(id)).toMatchObject({ state: "dead", completedAt: expect.any(Date) });
    const exhausted = await delivery(12);
    expect(await claimDomainDelivery()).toBeUndefined();
    expect(await row(exhausted)).toMatchObject({
      state: "dead",
      lastError: "Retry budget exhausted.",
    });
  });
});
