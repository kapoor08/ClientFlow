import { it, expect } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { userVerificationArtifacts } from "@/server/account/auth-artifacts";
if (process.env.CLIENTFLOW_TRANSACTION_TESTS !== "1")
  throw new Error("Set CLIENTFLOW_TRANSACTION_TESTS=1 to authorize the read-only account audit.");
it("CF-072 read-only configured-store auth-retention count audit", async () => {
  const url =
    process.env.NEON_DATABASE_URL ||
    process.env.DATABASE_URL ||
    process.env.CLIENTFLOW_TRANSACTION_TEST_DATABASE_URL;
  if (!url) throw new Error("Database audit is not configured.");
  const client = neon(url);
  const statement = sql`select
    (select count(*)::int from "user" where deleted_at is not null) as anonymized_users,
    (select count(*)::int from two_factor t join "user" u on u.id=t.user_id where u.deleted_at is not null) as factors,
    (select count(*)::int from account a join "user" u on u.id=a.user_id where u.deleted_at is not null) as accounts,
    (select count(*)::int from session s join "user" u on u.id=s.user_id where u.deleted_at is not null) as sessions,
    (select count(*)::int from verification where exists (
      select 1 from "user" deleted_subject where deleted_subject.deleted_at is not null
      and ${userVerificationArtifacts(sql`deleted_subject.id`)}
    )) as linked_verifications`;
  const query = new PgDialect().sqlToQuery(statement);
  const results = await client.transaction(
    [client.query("set local search_path = public"), client.query(query.sql, query.params)],
    { readOnly: true },
  );
  const report = results[1][0];
  mkdirSync("test-results", { recursive: true });
  writeFileSync(
    "test-results/account-erasure-audit.json",
    JSON.stringify({ checkedAt: new Date().toISOString(), counts: report }, null, 2),
  );
  // Counts only: never print identities, token values, secrets or URLs.
  console.log("CF-072 read-only auth audit", JSON.stringify(report));
  expect(report).toMatchObject({ factors: 0, accounts: 0, sessions: 0, linked_verifications: 0 });
});
