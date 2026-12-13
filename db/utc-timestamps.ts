import { sql } from "drizzle-orm";

/** Existing business timestamp columns are timezone-less and read as UTC by
 * Drizzle. Convert database instants explicitly before assigning/comparing them.
 * Do not use these expressions for genuine timestamptz columns.
 */
export const utcTransactionTimestamp = sql`(now() at time zone 'UTC')`;
/** Wall clock for expiring leases, including time spent waiting for a row lock. */
export const utcWallTimestamp = sql`(clock_timestamp() at time zone 'UTC')`;
