import "server-only";
import { sql } from "drizzle-orm";
import type { BatchItem, BatchResponse } from "drizzle-orm/batch";
import { dbForTenant } from "@/server/db/tenant-db";

/** Submit unexecuted queries with transaction-local tenant context in one HTTP batch.
 * RLS remains staged/disabled. This helper does not authorize organization IDs.
 */
export async function withTenant<T extends readonly [BatchItem<"pg">, ...BatchItem<"pg">[]]>(
  organizationId: string,
  queries: T,
): Promise<BatchResponse<T>> {
  if (typeof organizationId !== "string" || !organizationId.trim() || organizationId.includes("\0"))
    throw new Error("withTenant: organizationId is required.");
  if (!Array.isArray(queries) || !queries.length)
    throw new Error("withTenant: a non-empty batch of unexecuted queries is required.");
  const db = dbForTenant(organizationId);
  const [, ...results] = await db.batch([
    db.execute(sql`select set_config('app.current_org_id', ${organizationId}, true)`),
    ...queries,
  ]);
  return results as BatchResponse<T>;
}
