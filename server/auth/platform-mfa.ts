import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gt, inArray, like, lt } from "drizzle-orm";
import { db } from "@/server/db/client";
import { session as sessions, user, twoFactorTable, verification } from "@/db/auth-schema";
import type { Session } from "./auth";
import { isAccountEligible } from "./account-eligibility";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const proofId = (token: string) => `platform-mfa:${digest(token)}`;
/** Bounded nightly retention; leave other authentication workflows untouched. */
export async function cleanupExpiredPlatformMfaProofs() {
  const expired = db
    .select({ id: verification.id })
    .from(verification)
    .where(
      and(like(verification.identifier, "platform-mfa:%"), lt(verification.expiresAt, new Date())),
    )
    .limit(1000);
  const removed = await db
    .delete(verification)
    .where(inArray(verification.id, expired))
    .returning({ id: verification.id });
  return removed.length;
}
async function factorBinding(userId: string) {
  const [factor] = await db
    .select({ secret: twoFactorTable.secret })
    .from(twoFactorTable)
    .innerJoin(user, eq(twoFactorTable.userId, user.id))
    .where(
      and(eq(user.id, userId), eq(user.twoFactorEnabled, true), eq(twoFactorTable.verified, true)),
    )
    .limit(1);
  return factor ? digest(`${userId}:${factor.secret}`) : null;
}

/** A successful native TOTP/backup-code verification is the only writer. */
export async function recordPlatformMfaProof(token: string) {
  const [row] = await db
    .select({
      userId: user.id,
      isPlatformAdmin: user.isPlatformAdmin,
      isSuspended: user.isSuspended,
      deletedAt: user.deletedAt,
      deletionScheduledAt: user.deletionScheduledAt,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(user, eq(sessions.userId, user.id))
    .where(and(eq(sessions.token, token), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row?.isPlatformAdmin || !isAccountEligible(row)) return;
  const binding = await factorBinding(row.userId);
  if (!binding) return;
  const id = proofId(token);
  const expiresAt = new Date(Math.min(row.expiresAt.getTime(), Date.now() + 12 * 60 * 60 * 1000));
  await db
    .insert(verification)
    .values({ id, identifier: id, value: binding, expiresAt })
    .onConflictDoUpdate({
      target: verification.id,
      set: { value: binding, expiresAt, updatedAt: new Date() },
    });
}

/** No enrollment flag, client field, trusted-device cookie or older session substitutes for proof. */
export async function hasPlatformMfaProof(current: Session): Promise<boolean> {
  const binding = await factorBinding(current.user.id);
  if (!binding || !current.session?.token) return false;
  const id = proofId(current.session.token);
  const [proof] = await db
    .select({ id: verification.id })
    .from(verification)
    .where(
      and(
        eq(verification.id, id),
        eq(verification.identifier, id),
        eq(verification.value, binding),
        gt(verification.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return Boolean(proof);
}
