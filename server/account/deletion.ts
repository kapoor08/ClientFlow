import { DomainError } from "@/server/domain-errors";
import "server-only";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user, session, account, twoFactorTable, verification } from "@/db/auth-schema";
import { userVerificationArtifacts } from "./auth-artifacts";
import {
  organizations,
  organizationMemberships,
  roles,
  apiKeys,
  outboundWebhooks,
} from "@/db/schemas/access";
import {
  auditLogs,
  notifications,
  notificationPreferences,
  pushSubscriptions,
} from "@/db/schemas/platform";

/**
 * Self-service account deletion with a 30-day grace period.
 *
 * Flow:
 *   1. User requests deletion from `/settings/security` UI.
 *   2. `getDeletionBlockers(userId)` checks for reasons the delete must be
 *      refused (the user is the only owner of an org that still has other
 *      members - deleting would strand them with no admin).
 *   3. If clear, `scheduleDeletion(userId)` sets `deletion_scheduled_at` to
 *      now + 30 days and invalidates all sessions. The user can cancel any
 *      time in that window with `cancelDeletion(userId)`.
 *   4. The nightly housekeeping cron calls `anonymizeExpiredUsers()` which
 *      runs `anonymizeUser(userId)` for every user past their scheduled time.
 *
 * We anonymize rather than hard-delete the user row to preserve referential
 * integrity (many tables have `NO ACTION` FK constraints on user.id -
 * `apiKeys.createdByUserId`, `auditLogs.actorUserId`, etc.). This function's
 * profile/authentication erasure scope and retained history are documented in
 * docs/ACCOUNT_ERASURE.md; it is not an assertion that every stored PII field
 * or backup has been erased.
 */

export const GRACE_PERIOD_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type DeletionBlocker = {
  kind: "sole_owner_with_members";
  organizationId: string;
  organizationName: string;
  memberCount: number;
};

export type DeletionStatus = {
  scheduled: boolean;
  scheduledAt: Date | null;
  scheduledFor: Date | null;
  daysRemaining: number | null;
};

export async function getDeletionStatus(userId: string): Promise<DeletionStatus> {
  const [row] = await db
    .select({ deletionScheduledAt: user.deletionScheduledAt })
    .from(user)
    .where(eq(user.id, userId));
  if (!row?.deletionScheduledAt) {
    return {
      scheduled: false,
      scheduledAt: null,
      scheduledFor: null,
      daysRemaining: null,
    };
  }
  const scheduledFor = row.deletionScheduledAt;
  const daysRemaining = Math.max(0, Math.ceil((scheduledFor.getTime() - Date.now()) / MS_PER_DAY));
  return {
    scheduled: true,
    scheduledAt: scheduledFor,
    scheduledFor,
    daysRemaining,
  };
}

export async function getDeletionBlockers(userId: string): Promise<DeletionBlocker[]> {
  // Find every org where this user holds the "owner" role.
  const ownedOrgs = await db
    .select({
      organizationId: organizationMemberships.organizationId,
      organizationName: organizations.name,
    })
    .from(organizationMemberships)
    .innerJoin(roles, eq(roles.id, organizationMemberships.roleId))
    .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
    .where(
      and(
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, "active"),
        eq(roles.key, "owner"),
      ),
    );

  if (ownedOrgs.length === 0) return [];

  const blockers: DeletionBlocker[] = [];
  for (const org of ownedOrgs) {
    // Count OTHER active owners (same org, different user).
    const [otherOwner] = await db
      .select({ c: sql<number>`count(*)::int` })
      .from(organizationMemberships)
      .innerJoin(roles, eq(roles.id, organizationMemberships.roleId))
      .innerJoin(user, eq(user.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, org.organizationId),
          eq(organizationMemberships.status, "active"),
          eq(roles.key, "owner"),
          eq(user.isSuspended, false),
          isNull(user.deletedAt),
          isNull(user.deletionScheduledAt),
          sql`${organizationMemberships.userId} <> ${userId}`,
        ),
      );

    if ((otherOwner?.c ?? 0) > 0) continue; // another owner can take over

    // Sole owner - count other members in the org.
    const [memberCountRow] = await db
      .select({ c: sql<number>`count(*)::int` })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, org.organizationId),
          eq(organizationMemberships.status, "active"),
          sql`${organizationMemberships.userId} <> ${userId}`,
        ),
      );

    const memberCount = memberCountRow?.c ?? 0;
    if (memberCount > 0) {
      blockers.push({
        kind: "sole_owner_with_members",
        organizationId: org.organizationId,
        organizationName: org.organizationName,
        memberCount,
      });
    }
    // A sole-member workspace is allowed: finalization suspends it while
    // retaining its business records. A scheduled owner is not a successor.
  }

  return blockers;
}

export async function scheduleDeletion(userId: string): Promise<{
  scheduledFor: Date;
}> {
  if ((await getDeletionBlockers(userId)).length) {
    throw DomainError.conflict("Transfer workspace ownership before deleting your account.");
  }
  const now = new Date();
  const scheduledFor = new Date(now.getTime() + GRACE_PERIOD_DAYS * MS_PER_DAY);
  const [updated] = await db.batch([
    db
      .update(user)
      .set({ deletionScheduledAt: sql`coalesce(${user.deletionScheduledAt}, ${scheduledFor})` })
      .where(
        and(
          eq(user.id, userId),
          eq(user.isSuspended, false),
          isNull(user.deletedAt),
          or(isNull(user.deletionScheduledAt), gt(user.deletionScheduledAt, now)),
        ),
      )
      .returning({ scheduledFor: user.deletionScheduledAt }),
    db.delete(session).where(eq(session.userId, userId)),
  ]);
  // Invalidate every session immediately - the user is effectively signed out
  // on the next request. They can sign in again during the grace period to
  // cancel or finish up.
  if (!updated[0]?.scheduledFor) throw DomainError.unauthorized("Account access is unavailable.");
  return { scheduledFor: updated[0].scheduledFor };
}

export async function cancelDeletion(userId: string): Promise<void> {
  const updated = await db
    .update(user)
    .set({ deletionScheduledAt: null })
    .where(
      and(
        eq(user.id, userId),
        eq(user.isSuspended, false),
        isNull(user.deletedAt),
        or(isNull(user.deletionScheduledAt), gt(user.deletionScheduledAt, new Date())),
      ),
    )
    .returning({ id: user.id });
  if (!updated.length) throw DomainError.unauthorized("Account access is unavailable.");
}

/**
 * Erase authentication/profile data and end workspace access. Retain shared
 * business history under docs/ACCOUNT_ERASURE.md. Called by housekeeping.
 *
 * Neon HTTP's batch executes these statements atomically in a PostgreSQL
 * transaction. Its interactive transaction callback API is unsupported.
 */
export async function anonymizeUser(userId: string): Promise<void> {
  await db.batch([
    // Serialize concurrent account finalizations sharing a workspace. Lock
    // in stable order before changing memberships; subsequent statements see
    // the preceding finalizer's committed lifecycle changes.
    db
      .select({ id: organizations.id })
      .from(organizations)
      .where(
        sql`exists (
      select 1 from ${organizationMemberships} m
      where m.organization_id = ${organizations.id} and m.user_id = ${userId}
    )`,
      )
      .orderBy(organizations.id)
      .for("update"),
    // Must precede email rewriting and session deletion: those fields identify
    // email OTPs, authenticated MFA OTPs and pending challenge child records.
    db.delete(verification).where(userVerificationArtifacts(userId)),
    // 1. Cascade-safe: deleting these children removes rows outright.
    db.delete(session).where(eq(session.userId, userId)),
    db.delete(account).where(eq(account.userId, userId)),
    db.delete(twoFactorTable).where(eq(twoFactorTable.userId, userId)),
    db.delete(notifications).where(eq(notifications.userId, userId)),
    db.delete(notificationPreferences).where(eq(notificationPreferences.userId, userId)),
    db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)),

    // Retain membership identity for history, but remove every grant in every
    // workspace, including client and already-suspended memberships.
    db
      .update(organizationMemberships)
      .set({ status: "suspended", permissionOverrides: null })
      .where(eq(organizationMemberships.userId, userId)),
    // Re-evaluate at finalization, not just at request time: owners can leave
    // during the grace period. Never silently promote another member. Setting
    // both lifecycle fields blocks session and organization API-key access.
    db
      .update(organizations)
      .set({
        status: "suspended",
        isActive: false,
        suspendedAt: new Date(),
        suspendedReason:
          "Account deletion left this workspace without an eligible owner. Transfer ownership before restoring access.",
        suspendedByAdminUserId: null,
      })
      .where(
        and(
          eq(organizations.status, "active"),
          isNull(organizations.deletedAt),
          sql`exists (
      select 1 from ${organizationMemberships} affected
      where affected.organization_id = ${organizations.id} and affected.user_id = ${userId}
    )`,
          sql`not exists (
      select 1 from ${organizationMemberships} remaining
      join ${roles} owner_role on owner_role.id = remaining.role_id
      join ${user} owner_user on owner_user.id = remaining.user_id
      where remaining.organization_id = ${organizations.id}
        and remaining.status = 'active' and owner_role.key = 'owner'
        and owner_user.id <> ${userId} and owner_user.is_suspended = false
        and owner_user.deleted_at is null and owner_user.deletion_scheduled_at is null
    )`,
        ),
      ),

    // 2. NULL-out references on tables that retain the row but shouldn't
    //    continue pointing at a user who no longer exists as a person.
    db.update(apiKeys).set({ createdByUserId: null }).where(eq(apiKeys.createdByUserId, userId)),
    db
      .update(outboundWebhooks)
      .set({ createdByUserId: null })
      .where(eq(outboundWebhooks.createdByUserId, userId)),
    db.update(auditLogs).set({ actorUserId: null }).where(eq(auditLogs.actorUserId, userId)),
    db
      .update(organizationMemberships)
      .set({ invitedByUserId: null })
      .where(eq(organizationMemberships.invitedByUserId, userId)),
    db
      .update(organizations)
      .set({ suspendedByAdminUserId: null })
      .where(eq(organizations.suspendedByAdminUserId, userId)),

    // 3. Anonymize the user row itself. Preserving the row keeps remaining
    //    FK references (memberships, task authorship, time entries) valid.
    //    The email is rewritten to a unique sentinel so it can be reused by
    //    a new signup later.
    db
      .update(user)
      .set({
        email: `deleted-${userId}@deleted.clientflow.local`,
        name: "Deleted user",
        image: null,
        twoFactorEnabled: false,
        isSuspended: true,
        isPlatformAdmin: false,
        emailVerified: false,
        deletionScheduledAt: null,
        deletedAt: new Date(),
      })
      .where(eq(user.id, userId)),
  ]);
}

/**
 * Find every user whose deletion grace period has elapsed and has not yet
 * been anonymized, then anonymize each one. Errors are per-user - one bad
 * user does not block the others.
 */
export async function anonymizeExpiredUsers(): Promise<{
  processed: number;
  errors: number;
}> {
  const expired = await db
    .select({ id: user.id })
    .from(user)
    .where(
      and(
        sql`${user.deletionScheduledAt} is not null`,
        sql`${user.deletionScheduledAt} <= now()`,
        sql`${user.deletedAt} is null`,
      ),
    );

  if (expired.length === 0) return { processed: 0, errors: 0 };

  let processed = 0;
  let errors = 0;
  for (const { id } of expired) {
    try {
      await anonymizeUser(id);
      processed += 1;
    } catch {
      errors += 1;
    }
  }
  return { processed, errors };
}
