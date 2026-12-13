import { it, expect } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
if (process.env.CLIENTFLOW_TRANSACTION_TESTS !== "1")
  throw new Error("Set CLIENTFLOW_TRANSACTION_TESTS=1 to authorize the read-only lifecycle audit.");
it("CF-073 read-only configured-store membership reconciliation", async () => {
  const url =
    process.env.NEON_DATABASE_URL ||
    process.env.DATABASE_URL ||
    process.env.CLIENTFLOW_TRANSACTION_TEST_DATABASE_URL;
  if (!url) throw new Error("Database audit is not configured.");
  const client = neon(url);
  const results = await client.transaction(
    [
      client.query("set local search_path = public"),
      client.query(`select
      (select count(*)::int from "user" where deleted_at is not null) as anonymized_users,
      (select count(*)::int from organization_memberships m join "user" u on u.id=m.user_id
        where u.deleted_at is not null and (m.status <> 'suspended' or m.permission_overrides is not null)) as retained_grants,
      (select count(*)::int from organizations o where o.status='active' and o.deleted_at is null
        and exists (select 1 from organization_memberships m join "user" u on u.id=m.user_id
          where m.organization_id=o.id and u.deleted_at is not null)
        and not exists (select 1 from organization_memberships m join roles r on r.id=m.role_id
          join "user" u on u.id=m.user_id where m.organization_id=o.id and m.status='active'
          and r.key='owner' and u.is_suspended=false and u.deleted_at is null and u.deletion_scheduled_at is null)) as active_ownerless_workspaces`),
    ],
    { readOnly: true },
  );
  const report = results[1][0];
  mkdirSync("test-results", { recursive: true });
  writeFileSync(
    "test-results/account-membership-audit.json",
    JSON.stringify({ checkedAt: new Date().toISOString(), counts: report }, null, 2),
  );
  expect(report).toMatchObject({ retained_grants: 0, active_ownerless_workspaces: 0 });
});
