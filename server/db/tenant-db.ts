import "server-only";
import type { NeonHttpDatabase } from "drizzle-orm/neon-http";
import { db } from "@/server/db/client";
import { tenantDatabase } from "@/server/db/tenant-client";
import { assertTenantIdentifier } from "@/server/db/tenant-scope";
import { databaseIsolationMode } from "@/server/db/config";

/** Migration bridge. Application mode retains existing scoped SQL while role
 * provisioning/call-site conversion is staged. RLS mode requires the restricted
 * connection and its transaction guard; it never falls back to the owner.
 */
export function dbForTenant(organizationId: string): NeonHttpDatabase {
  assertTenantIdentifier(organizationId);
  const mode = databaseIsolationMode();
  if (mode === "application") return db;
  return tenantDatabase(organizationId);
}
