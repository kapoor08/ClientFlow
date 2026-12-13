import { sql } from "drizzle-orm";
import { check } from "drizzle-orm/pg-core";
import { BUSINESS_INVARIANTS } from "../business-invariants";

/** Static column expressions keep the Drizzle schema and audited SQL in sync. */
export function businessChecks(table: string) {
  return BUSINESS_INVARIANTS.filter((invariant) => invariant.table === table).map((invariant) =>
    check(invariant.name, sql.raw(invariant.expression)),
  );
}
