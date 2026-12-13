import "server-only";
import { sql, type SQL } from "drizzle-orm";

/** Calendar-month quotas always use UTC, independent of organization timezone
 * or subscription renewal dates. Billing display and quota checks share this
 * expression with metering; database admission triggers use the same policy.
 * UTC month at statement start, stable even if a row-lock wait crosses midnight.
 * The optional SQL clock supports deterministic database boundary tests; usage
 * callers always use the database clock and cannot select/backdate a bucket.
 */
export function utcUsageMonth(clock: SQL = sql`statement_timestamp()`): SQL {
  return sql`date_trunc('month', ${clock} at time zone 'UTC')`;
}
