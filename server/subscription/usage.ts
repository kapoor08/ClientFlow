import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { usageCounters } from "@/db/schema";
import { utcUsageMonth } from "./usage-period";

export type UsageCheckResult = {
  used: number;
  limit: number;
  percent: number;
  isBlocked: boolean;
  isWarning: boolean;
};

export async function checkMonthlyUsage(
  organizationId: string,
  featureKey: string,
  limit: number,
): Promise<UsageCheckResult> {
  const tenantDb = dbForTenant(organizationId);
  const [row] = await tenantDb
    .select({ usedValue: usageCounters.usedValue })
    .from(usageCounters)
    .where(
      and(
        eq(usageCounters.organizationId, organizationId),
        eq(usageCounters.featureKey, featureKey),
        eq(usageCounters.periodStart, utcUsageMonth()),
      ),
    )
    .limit(1);

  const used = row?.usedValue ?? 0;
  const percent = limit > 0 ? Math.round((used / limit) * 100) : 100;

  return {
    used,
    limit,
    percent,
    isBlocked: used >= limit,
    isWarning: percent >= 80 && used < limit,
  };
}

/** Atomic metering, not quota reservation. Retrying after an ambiguous
 * acknowledgement can count again; callers still own operation deduplication.
 */
export async function incrementMonthlyUsage(
  organizationId: string,
  featureKey: string,
): Promise<void> {
  const start = utcUsageMonth();
  const tenantDb = dbForTenant(organizationId);
  await tenantDb
    .insert(usageCounters)
    .values({
      id: crypto.randomUUID(),
      organizationId,
      featureKey,
      periodStart: start,
      periodEnd: sql`${start} + interval '1 month'`,
      usedValue: 1,
    })
    .onConflictDoUpdate({
      target: [usageCounters.organizationId, usageCounters.featureKey, usageCounters.periodStart],
      set: {
        usedValue: sql`${usageCounters.usedValue} + 1`,
        updatedAt: sql`statement_timestamp() at time zone 'UTC'`,
      },
    });
}
