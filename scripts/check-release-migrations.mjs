import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { neon } from "@neondatabase/serverless";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** A deliberately narrow automated expand lane. New syntax needs reviewed
 * compatibility tests, not a comment/checkbox claiming arbitrary SQL is safe. */
export function isSupportedExpansion(sql) {
  const id = '(?:[A-Za-z_][A-Za-z0-9_]*|"[A-Za-z_][A-Za-z0-9_]*")';
  const table = `${id}(?:\\.${id})?`;
  const type =
    "(?:text|integer|int|bigint|boolean|jsonb|uuid|date|timestamp(?:\\s+with(?:out)?\\s+time\\s+zone)?|numeric(?:\\(\\d{1,3}(?:,\\s*\\d{1,3})?\\))?|varchar\\(\\d{1,5}\\))";
  const add = new RegExp(
    `^ALTER\\s+TABLE\\s+${table}\\s+ADD\\s+COLUMN\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${id}\\s+${type}(?:\\s+NULL)?$`,
    "i",
  );
  const statements = sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  return statements.length > 0 && statements.every((statement) => add.test(statement));
}
/** @returns {Array<{tag: string, when: number, hash: string, sql: string}>} */
export function migrationCatalog(directory = join(root, "drizzle")) {
  const journal = JSON.parse(readFileSync(join(directory, "meta/_journal.json"), "utf8"));
  const entries = journal.entries.map((entry) => {
    if (!/^\d{4}_[A-Za-z0-9_]+$/.test(entry.tag)) throw new Error("Unsupported migration tag.");
    const sql = readFileSync(join(directory, `${entry.tag}.sql`), "utf8");
    return {
      tag: entry.tag,
      when: Number(entry.when),
      hash: createHash("sha256").update(sql).digest("hex"),
      sql,
    };
  });
  if (
    entries.some(
      (entry, index) =>
        !Number.isSafeInteger(entry.when) || (index > 0 && entry.when <= entries[index - 1].when),
    )
  )
    throw new Error("Migration timestamps must be strictly ordered.");
  return entries;
}
export function validateReleasePlan(catalog, applied) {
  if (!applied.length)
    throw new Error("Initial database bootstrap needs a separate reviewed procedure.");
  if (applied.length > catalog.length)
    throw new Error("Database journal is ahead of this release.");
  applied.forEach((entry, index) => {
    if (Number(entry.created_at) !== catalog[index].when || entry.hash !== catalog[index].hash)
      throw new Error("Database migration history does not match this release prefix.");
  });
  const pending = catalog.slice(applied.length);
  if (pending.some((entry) => !isSupportedExpansion(entry.sql)))
    throw new Error("Pending SQL is outside the supported expand-only release lane.");
  return {
    appliedCount: applied.length,
    pendingCount: pending.length,
    pending: pending.map(({ tag, hash }) => ({ tag, hash })),
  };
}
/** @param {Record<string, string | undefined>} [env] */
export function assertReleaseApproval(env = process.env) {
  if (
    env.CI !== "true" ||
    env.MIGRATION_COMPATIBILITY_REVIEWED !== "true" ||
    env.MIGRATION_RESTORE_VERIFIED !== "true"
  )
    throw new Error("Release compatibility and restore review are required.");
  if (
    !/^[a-f0-9]{40,64}$/i.test(env.GITHUB_SHA || "") ||
    env.MIGRATION_EXPECTED_SHA !== env.GITHUB_SHA
  )
    throw new Error("The approved commit must match the release commit.");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,100}$/.test(env.MIGRATION_BACKUP_REFERENCE || ""))
    throw new Error("A nonsecret backup/checkpoint reference is required.");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,100}$/.test(env.MIGRATION_CANDIDATE_REFERENCE || ""))
    throw new Error("A reviewed READY candidate reference is required.");
  if (!env.DATABASE_URL || env.NEON_DATABASE_URL !== env.DATABASE_URL)
    throw new Error("Release migration credentials must name one explicit database target.");
}
export async function checkProductionMigrationPlan(env = process.env) {
  assertReleaseApproval(env);
  const client = neon(env.DATABASE_URL);
  const [lookup] = await client.transaction(
    [client.query("select to_regclass('drizzle.__drizzle_migrations') is not null as present")],
    { readOnly: true },
  );
  if (!lookup[0]?.present) throw new Error("Production migration ledger is not initialized.");
  const [rows] = await client.transaction(
    [
      client.query(
        "select hash, created_at from drizzle.__drizzle_migrations order by created_at, id",
      ),
    ],
    { readOnly: true },
  );
  return validateReleasePlan(migrationCatalog(), rows);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await checkProductionMigrationPlan();
    if (process.argv.includes("--expect-current") && report.pendingCount)
      throw new Error("Migration ledger still has pending changes.");
    console.log(JSON.stringify(report));
  } catch {
    console.error(
      "Release migration preflight failed. Review commit approval, backup, journal continuity and pending SQL privately. No migration was applied by this preflight.",
    );
    process.exitCode = 1;
  }
}
