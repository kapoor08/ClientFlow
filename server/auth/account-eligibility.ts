import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";

export type AccountLifecycle = {
  isSuspended: boolean;
  deletedAt: Date | null;
  deletionScheduledAt: Date | null;
};

/** Pending deletion permits sign-in/cancellation only before the deadline. */
export function isAccountEligible(
  account: AccountLifecycle | null | undefined,
  now = Date.now(),
): account is AccountLifecycle {
  if (!account || account.isSuspended !== false || account.deletedAt !== null) return false;
  if (account.deletionScheduledAt === null) return true;
  const deadline = new Date(account.deletionScheduledAt).getTime();
  return Number.isFinite(deadline) && deadline > now;
}

export async function loadAccountLifecycle(userId: string): Promise<AccountLifecycle | null> {
  const [account] = await db
    .select({
      isSuspended: user.isSuspended,
      deletedAt: user.deletedAt,
      deletionScheduledAt: user.deletionScheduledAt,
    })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return account ?? null;
}
