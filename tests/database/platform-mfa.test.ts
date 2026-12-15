import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user, session, twoFactorTable, verification } from "@/db/auth-schema";
import {
  hasPlatformMfaProof,
  recordPlatformMfaProof,
  cleanupExpiredPlatformMfaProofs,
} from "@/server/auth/platform-mfa";
import type { Session } from "@/server/auth/auth";
const prefix = `po018-${randomUUID()}`;
const id = (key: string) => `${prefix}-${key}`;
const token = (key: string) => id(`private-token-${key}`);
const current = (key = "one") =>
  ({ user: { id: id("admin") }, session: { id: id(key), token: token(key) } }) as Session;
beforeAll(async () => {
  await db.insert(user).values([
    {
      id: id("admin"),
      name: "Synthetic MFA admin",
      email: `${prefix}@example.invalid`,
      isPlatformAdmin: true,
      twoFactorEnabled: true,
    },
    {
      id: id("ordinary"),
      name: "Ordinary",
      email: `ordinary-${prefix}@example.invalid`,
      twoFactorEnabled: true,
    },
  ]);
  await db.insert(twoFactorTable).values([
    {
      id: id("factor"),
      userId: id("admin"),
      secret: "synthetic-encrypted-factor",
      backupCodes: "[]",
      verified: true,
    },
    {
      id: id("ordinary-factor"),
      userId: id("ordinary"),
      secret: "ordinary-factor",
      backupCodes: "[]",
      verified: true,
    },
  ]);
  await db.insert(session).values(
    ["one", "two", "expired", "ordinary"].map((key) => ({
      id: id(key),
      userId: id(key === "ordinary" ? "ordinary" : "admin"),
      token: token(key),
      expiresAt: new Date(Date.now() + (key === "expired" ? -1000 : 86400000)),
      updatedAt: new Date(),
    })),
  );
});
afterAll(async () => {
  await db.delete(verification).where(eq(verification.id, id("other-workflow")));
  await db.delete(verification).where(like(verification.identifier, "platform-mfa:%"));
  await db.delete(user).where(inArray(user.id, [id("admin"), id("ordinary")]));
});
describe("platform MFA session attestations", () => {
  it("preserves live proofs and other authentication workflows during cleanup", async () => {
    await db.insert(verification).values([
      {
        id: `platform-mfa:${id("expired-proof")}`,
        identifier: `platform-mfa:${id("expired-proof")}`,
        value: "synthetic",
        expiresAt: new Date(0),
      },
      {
        id: `platform-mfa:${id("live-proof")}`,
        identifier: `platform-mfa:${id("live-proof")}`,
        value: "synthetic",
        expiresAt: new Date(Date.now() + 60000),
      },
      {
        id: id("other-workflow"),
        identifier: "different-auth-purpose",
        value: "synthetic",
        expiresAt: new Date(0),
      },
    ]);
    expect(await cleanupExpiredPlatformMfaProofs()).toBeGreaterThanOrEqual(1);
    const rows = await db.select({ id: verification.id }).from(verification);
    expect(rows.map((row) => row.id)).not.toContain(`platform-mfa:${id("expired-proof")}`);
    expect(rows.map((row) => row.id)).toContain(`platform-mfa:${id("live-proof")}`);
    expect(rows.map((row) => row.id)).toContain(id("other-workflow"));
  });
  it("does not grant enrolled admins without a proof", async () =>
    expect(await hasPlatformMfaProof(current())).toBe(false));
  it("binds proof to one live session, with no workspace or subscription", async () => {
    await recordPlatformMfaProof(token("one"));
    expect(await hasPlatformMfaProof(current())).toBe(true);
    expect(await hasPlatformMfaProof(current("two"))).toBe(false);
  });
  it("does not store raw tokens or factor secrets in proof values", async () => {
    await recordPlatformMfaProof(token("one"));
    const rows = await db
      .select()
      .from(verification)
      .where(like(verification.identifier, "platform-mfa:%"));
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(token("one"));
    expect(JSON.stringify(rows)).not.toContain("synthetic-encrypted-factor");
    expect(rows.every((row) => row.expiresAt.getTime() <= Date.now() + 12 * 3600000)).toBe(true);
  });
  it("invalidates proofs when MFA is disabled or its secret changes", async () => {
    await recordPlatformMfaProof(token("one"));
    await db
      .update(user)
      .set({ twoFactorEnabled: false })
      .where(eq(user.id, id("admin")));
    expect(await hasPlatformMfaProof(current())).toBe(false);
    await db
      .update(user)
      .set({ twoFactorEnabled: true })
      .where(eq(user.id, id("admin")));
    await db
      .update(twoFactorTable)
      .set({ secret: "replacement-factor" })
      .where(eq(twoFactorTable.id, id("factor")));
    expect(await hasPlatformMfaProof(current())).toBe(false);
  });
  it("rejects expired proof and unverified factors", async () => {
    await recordPlatformMfaProof(token("one"));
    await db
      .update(verification)
      .set({ expiresAt: new Date(0) })
      .where(like(verification.identifier, "platform-mfa:%"));
    expect(await hasPlatformMfaProof(current())).toBe(false);
    await db
      .update(twoFactorTable)
      .set({ verified: false })
      .where(eq(twoFactorTable.id, id("factor")));
    await recordPlatformMfaProof(token("two"));
    expect(await hasPlatformMfaProof(current("two"))).toBe(false);
    await db
      .update(twoFactorTable)
      .set({ verified: true })
      .where(eq(twoFactorTable.id, id("factor")));
  });
  it("does not grant proofs for expired, unknown, suspended or ordinary sessions", async () => {
    for (const key of ["expired", "missing", "ordinary"]) await recordPlatformMfaProof(token(key));
    expect(await hasPlatformMfaProof(current("expired"))).toBe(false);
    await db
      .update(user)
      .set({ isSuspended: true })
      .where(eq(user.id, id("admin")));
    await recordPlatformMfaProof(token("two"));
    expect(await hasPlatformMfaProof(current("two"))).toBe(false);
    await db
      .update(user)
      .set({ isSuspended: false })
      .where(eq(user.id, id("admin")));
  });
});
