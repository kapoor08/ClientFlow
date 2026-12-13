import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { connect } from "node:net";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@neondatabase/serverless";
import { runDatabaseTests } from "../database-tests/run.mjs";
import { ownedDatabase } from "../migration-smoke/run.mjs";
import { seedCriticalDatabase } from "../critical-tests/seed.mjs";
import { assertOwnedTarget, digest, pgCommand, verifyArchive } from "./restore-policy.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = join(root, "test-results/operations/drill-summary.json");
function systemEnvironment() {
  const env = {};
  for (const key of [
    "PATH",
    "Path",
    "PATHEXT",
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "HOME",
    "USERPROFILE",
    "LOCALAPPDATA",
    "APPDATA",
    "COMSPEC",
  ])
    if (process.env[key]) env[key] = process.env[key];
  return env;
}
async function command(command, args, env, input) {
  const child = spawn(command, args, {
    cwd: root,
    env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let bytes = 0;
  const chunks = [];
  child.stdout.on("data", (chunk) => {
    bytes += chunk.length;
    if (bytes > 64 * 1024 * 1024) child.kill();
    else chunks.push(chunk);
  });
  // SQL/provider diagnostics and binary archives never reach shared logs/artifacts.
  child.stderr.resume();
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, 120000);
  try {
    const code = await new Promise((ok, fail) => {
      child.once("error", fail);
      child.once("close", ok);
    });
    if (code !== 0 || timedOut || bytes > 64 * 1024 * 1024)
      throw new Error("Owned drill subprocess failed.");
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(timer);
  }
}
const identifier = (name) => {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) throw new Error("Unexpected drill identifier.");
  return `"${name}"`;
};
async function snapshot(client) {
  const tables = (
    await client.query(
      "SELECT schemaname,tablename FROM pg_tables WHERE schemaname IN ('public','drizzle') ORDER BY schemaname,tablename",
    )
  ).rows;
  const contents = [];
  for (const table of tables) {
    const relation = `${identifier(table.schemaname)}.${identifier(table.tablename)}`;
    const result = await client.query(
      `SELECT count(*)::int AS count,md5(coalesce(string_agg(row_to_json(t)::text,E'\\n' ORDER BY row_to_json(t)::text),'')) AS fingerprint FROM ${relation} t`,
    );
    contents.push({ relation, ...result.rows[0] });
  }
  const constraints = (
    await client.query(
      "SELECT n.nspname,c.relname,k.conname,pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','drizzle') ORDER BY 1,2,3",
    )
  ).rows;
  const columns = (
    await client.query(
      "SELECT table_schema,table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema IN ('public','drizzle') ORDER BY table_schema,table_name,ordinal_position",
    )
  ).rows;
  const indexes = (
    await client.query(
      "SELECT schemaname,tablename,indexname,indexdef FROM pg_indexes WHERE schemaname IN ('public','drizzle') ORDER BY 1,2,3",
    )
  ).rows;
  const functions = (
    await client.query(
      "SELECT n.nspname,p.proname,pg_get_functiondef(p.oid) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','drizzle') AND p.prokind IN ('f','p') ORDER BY 1,2,3",
    )
  ).rows;
  const triggers = (
    await client.query(
      "SELECT n.nspname,c.relname,t.tgname,pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','drizzle') AND NOT t.tgisinternal ORDER BY 1,2,3",
    )
  ).rows;
  const sequences = [];
  for (const row of (
    await client.query(
      "SELECT schemaname,sequencename FROM pg_sequences WHERE schemaname IN ('public','drizzle') ORDER BY 1,2",
    )
  ).rows) {
    const name = `${identifier(row.schemaname)}.${identifier(row.sequencename)}`;
    sequences.push({
      name,
      ...(await client.query(`SELECT last_value::text,is_called FROM ${name}`)).rows[0],
    });
  }
  return {
    tables: tables.length,
    constraints: constraints.length,
    fingerprint: digest(
      JSON.stringify({ contents, constraints, columns, indexes, sequences, functions, triggers }),
    ),
  };
}
export async function runOperationsDrill() {
  if (process.env.CLIENTFLOW_OPERATIONS_DRILL !== "1")
    throw new Error("Opt in to disposable operations drills.");
  mkdirSync(dirname(output), { recursive: true });
  rmSync(output, { force: true });
  process.env.CLIENTFLOW_DATABASE_TESTS = "1";
  process.env.CLIENTFLOW_DATABASE_TEST_PORT = process.env.CLIENTFLOW_OPERATIONS_DB_PORT || "5432";
  const port = Number(process.env.CLIENTFLOW_DATABASE_TEST_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error("Invalid local drill port.");
  // Fail promptly when the optional local service is absent, before opening a
  // WebSocket proxy or creating any fixture database.
  await new Promise((ok, fail) => {
    const socket = connect({ host: "127.0.0.1", port });
    socket.setTimeout(2000);
    socket.once("connect", () => {
      socket.destroy();
      ok();
    });
    socket.once("timeout", () => {
      socket.destroy();
      fail(new Error("Local PostgreSQL unavailable."));
    });
    socket.once("error", fail);
  });
  await runDatabaseTests(async ({ databaseUrl, httpEndpoint }) => {
    const target = assertOwnedTarget(databaseUrl);
    await seedCriticalDatabase(databaseUrl);
    const directory = mkdtempSync(join(root, "test-results/cf093-archive-"));
    const adminUrl = new URL(databaseUrl);
    adminUrl.pathname = "/postgres";
    const admin = new Client(adminUrl.href),
      source = new Client(databaseUrl);
    const restoredName = `cf083_${randomUUID().replaceAll("-", "")}`;
    const restoreUrl = new URL(databaseUrl);
    restoreUrl.pathname = `/${restoredName}`;
    const restored = new Client(restoreUrl.href);
    let created = false,
      connected = false;
    try {
      await admin.connect();
      await source.connect();
      const env = {
        ...systemEnvironment(),
        NODE_ENV: "test",
        CLIENTFLOW_DATABASE_TESTS: "1",
        CLIENTFLOW_DATABASE_TEST_NAME: target.pathname.slice(1),
        DATABASE_URL: databaseUrl,
        NEON_DATABASE_URL: databaseUrl,
        CLIENTFLOW_DATABASE_HTTP_ENDPOINT: httpEndpoint,
        CLIENTFLOW_OPERATIONS_DRILL: "1",
        CRON_SECRET: "cf093-owned-fixture-only",
        PGPASSWORD: "cf083-test-only",
        PGPORT: target.port || "5432",
      };
      await command(
        process.execPath,
        [
          join(root, "node_modules/vitest/vitest.mjs"),
          "run",
          "--config=vitest.operations.config.ts",
        ],
        env,
      );
      const before = await snapshot(source);
      const dump = pgCommand(
        "pg_dump",
        target.pathname.slice(1),
        process.env.CLIENTFLOW_OPERATIONS_PG_CONTAINER,
      );
      const started = Date.now();
      const archive = await command(dump.command, dump.args, env);
      const archiveDigest = digest(archive);
      verifyArchive(archive, archiveDigest);
      // A corrupted archive is rejected before a restore command can run.
      const corrupt = Buffer.from(archive);
      corrupt[corrupt.length - 1] ^= 1;
      let rejected = false;
      try {
        verifyArchive(corrupt, archiveDigest);
      } catch {
        rejected = true;
      }
      if (!rejected) throw new Error("Archive corruption proof failed.");
      writeFileSync(join(directory, "synthetic.dump"), archive, { mode: 0o600 });
      const backupDurationMs = Date.now() - started;
      // Deliberate write after the checkpoint: recovery must not invent it.
      await source.query(
        "INSERT INTO plans(id,code,name) VALUES('cf093-after-checkpoint','cf093-after-checkpoint','Synthetic post-backup write')",
      );
      await admin.query(`CREATE DATABASE ${ownedDatabase(restoredName)}`);
      created = true;
      const restore = pgCommand(
        "pg_restore",
        restoredName,
        process.env.CLIENTFLOW_OPERATIONS_PG_CONTAINER,
      );
      const restoreStarted = Date.now();
      const persistedArchive = readFileSync(join(directory, "synthetic.dump"));
      verifyArchive(persistedArchive, archiveDigest);
      await command(restore.command, restore.args, env, persistedArchive);
      await restored.connect();
      connected = true;
      const after = await snapshot(restored);
      if (before.fingerprint !== after.fingerprint)
        throw new Error("Restored data/schema/sequence fingerprints differ.");
      if (
        (
          await restored.query(
            "SELECT count(*)::int AS count FROM plans WHERE id='cf093-after-checkpoint'",
          )
        ).rows[0].count !== 0
      )
        throw new Error("Recovery checkpoint assertion failed.");
      const report = {
        passed: true,
        scope: "synthetic-local-only",
        tables: after.tables,
        constraints: after.constraints,
        backupDurationMs,
        restoreAndVerificationDurationMs: Date.now() - restoreStarted,
        archiveBytes: archive.length,
        archiveSha256: archiveDigest,
        corruptionRejected: true,
        postCheckpointWriteAbsent: true,
        hostedBackupVerified: false,
      };
      writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
      console.log(JSON.stringify(report));
    } finally {
      if (connected) await restored.end();
      await source.end();
      try {
        if (created) await admin.query(`DROP DATABASE ${ownedDatabase(restoredName)} WITH (FORCE)`);
      } finally {
        await admin.end();
        if (
          dirname(directory) !== join(root, "test-results") ||
          !/^cf093-archive-/.test(directory.split(/[\\/]/).pop())
        )
          throw new Error("Unowned archive cleanup refused.");
        rmSync(directory, { recursive: true, force: true });
      }
    }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await runOperationsDrill();
  } catch {
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(
      output,
      JSON.stringify({ passed: false, status: "unavailable", hostedBackupVerified: false }) + "\n",
    );
    console.error(
      "Isolated operations drill failed or unavailable. No hosted restore success was established.",
    );
    process.exitCode = 1;
  }
}
