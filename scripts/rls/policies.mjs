import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import {
  renderTenantPolicies,
  validateOwnershipInventory,
  protectedTables,
} from "../../db/tenant-ownership-v1.mjs";

export function reviewedPolicyMigration() {
  // Frozen to migration 0058. Future schema/policy changes need a new inventory
  // version and migration; never regenerate an applied historical migration.
  validateOwnershipInventory(
    JSON.parse(
      readFileSync(new URL("../../drizzle/meta/0058_snapshot.json", import.meta.url), "utf8"),
    ),
  );
  return (
    "-- CF-053: install policies only. RLS stays disabled; no roles or grants change.\n" +
    "-- The restrictive guard prevents another permissive policy widening tenant access.\n" +
    "-- Runtime context, separate non-bypass roles and global repository coverage are prerequisites for activation.\n" +
    "SET LOCAL lock_timeout = '5s';\n--> statement-breakpoint\n" +
    "SET LOCAL statement_timeout = '60s';\n--> statement-breakpoint\n" +
    renderTenantPolicies() +
    "\n"
  );
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = new URL("../../drizzle/0058_tenant_rls_policies.sql", import.meta.url);
  if (process.argv.length === 3 && process.argv[2] === "--write")
    writeFileSync(file, reviewedPolicyMigration());
  else if (process.argv.length !== 2)
    throw new Error("Only --write or read-only checking is supported");
  if (readFileSync(file, "utf8") !== reviewedPolicyMigration())
    throw new Error("Policy migration drift: review inventory and regenerate explicitly");
  console.log(
    JSON.stringify({
      passed: true,
      policyTables: protectedTables.length,
      policies: protectedTables.length * 2,
      activation: false,
    }),
  );
}
