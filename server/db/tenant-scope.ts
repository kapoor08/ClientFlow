import "server-only";
import { and, eq, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { DomainError } from "@/server/domain-errors";

type TenantTable = { organizationId: AnyPgColumn };
type TenantRecord = TenantTable & { id: AnyPgColumn };

export function assertTenantIdentifier(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 256 ||
    value.trim() !== value ||
    value.includes("\0")
  )
    throw DomainError.validation("A valid tenant or resource identifier is required.");
}

/** Query boundary, not authentication. Obtain the organization from a verified
 * workspace/key/job principal. Additional predicates can only narrow the scope.
 */
export function tenantWhere(
  table: TenantTable,
  organizationId: string,
  ...conditions: (SQL | undefined)[]
): SQL {
  assertTenantIdentifier(organizationId);
  return and(eq(table.organizationId, organizationId), ...conditions)!;
}

/** Apply on the write itself, even when an earlier read checked ownership. */
export function tenantRecordWhere(
  table: TenantRecord,
  organizationId: string,
  id: string,
  ...conditions: (SQL | undefined)[]
): SQL {
  assertTenantIdentifier(id);
  return tenantWhere(table, organizationId, eq(table.id, id), ...conditions);
}
