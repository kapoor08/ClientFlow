import { createRequire } from "node:module";
import { connect } from "node:net";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { dirname, join, resolve, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client, neonConfig } from "@neondatabase/serverless";
import ws from "ws";
import { migrationCatalog, validateReleasePlan } from "../check-release-migrations.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const journal = JSON.parse(readFileSync(join(root, "drizzle/meta/_journal.json"), "utf8"));
const catalog = migrationCatalog();

/** @param {Record<string, string | undefined>} [env] */
export function smokePort(env = process.env) {
  const port = Number(env.CLIENTFLOW_MIGRATION_TEST_PORT || 5432);
  if (
    env.CLIENTFLOW_MIGRATION_SMOKE !== "1" ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535
  )
    throw new Error("Opt in to the disposable localhost PostgreSQL smoke test.");
  return port;
}
export function ownedDatabase(name) {
  if (!/^cf083_[a-f0-9]{32}$/.test(name)) throw new Error("Not an owned smoke database.");
  return `"${name}"`;
}
function check(condition, description) {
  if (!condition) throw new Error(description);
}
// This proxy has no selectable destination: loopback PostgreSQL only. It exists
// only for this process lifetime, never in the application or production config.
export async function localProxy(port) {
  const server = new ws.Server({ host: "127.0.0.1", port: 0 });
  await new Promise((ok, fail) => {
    server.once("listening", ok);
    server.once("error", fail);
  });
  const sockets = new Set();
  server.on("connection", (socket) => {
    const tcp = connect({ host: "127.0.0.1", port });
    tcp.setNoDelay(true);
    sockets.add(tcp);
    socket.on("message", (data) => tcp.write(Buffer.from(data)));
    tcp.on("data", (data) => {
      if (socket.readyState === ws.OPEN) socket.send(data);
    });
    tcp.on("error", () => socket.close());
    tcp.on("close", () => {
      sockets.delete(tcp);
      socket.close();
    });
    socket.on("close", () => tcp.destroy());
    socket.on("error", () => tcp.destroy());
  });
  return {
    port: server.address().port,
    close: async () => {
      for (const socket of server.clients) socket.terminate();
      for (const tcp of sockets) tcp.destroy();
      await new Promise((ok) => server.close(ok));
    },
  };
}
export async function migrate(config, url, proxyPort, expectFailure = false) {
  const env = {
    ...process.env,
    DATABASE_URL: url,
    NEON_DATABASE_URL: url,
    CLIENTFLOW_MIGRATION_SMOKE: "1",
    CLIENTFLOW_MIGRATION_PROXY_PORT: String(proxyPort),
    NODE_OPTIONS: `--import=${pathToFileURL(join(root, "scripts/migration-smoke/neon-local.mjs")).href}`,
    DOTENV_CONFIG_PATH: join(dirname(config), "empty.env"),
    CI: "true",
    NO_COLOR: "1",
  };
  const configArgument = relative(root, config).replaceAll("\\", "/");
  const args = ["run", "db:migrate", "--", `--config=${configArgument}`];
  // npm.cmd requires cmd.exe on Windows; only a generated workspace path enters
  // this command. Refuse shell metacharacters rather than interpolating them.
  if (
    !/^test-results\/cf083-smoke-[A-Za-z0-9_-]+\/(fresh|upgrade|recovery)\.config\.ts$/.test(
      configArgument,
    )
  )
    throw new Error("Unsupported smoke workspace path.");
  const windows = process.platform === "win32";
  const child = spawn(
    windows ? "cmd.exe" : "npm",
    windows ? ["/d", "/s", "/c", `npm.cmd run db:migrate -- --config=${configArgument}`] : args,
    { cwd: root, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (data) => {
    output += data;
  });
  child.stderr.on("data", (data) => {
    output += data;
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, 120000);
  let code;
  try {
    code = await new Promise((ok, fail) => {
      child.once("error", fail);
      child.once("close", ok);
    });
  } finally {
    clearTimeout(timer);
  }
  check(!timedOut, "Migration subprocess timed out; this is not an expected data rejection.");
  check(
    output.includes("Using '@neondatabase/serverless' driver"),
    "Migration CLI must select the installed Neon driver.",
  );
  if (expectFailure) {
    check(
      Number.isInteger(code) && code > 0 && !output.includes("migrations applied successfully"),
      "Expected pending-upgrade rejection was not observed.",
    );
  } else {
    check(
      code === 0 && output.includes("migrations applied successfully"),
      `Migration command failed (SQLSTATE ${output.match(/code: ['"]([A-Z0-9]{5})['"]/)?.[1] || "unavailable"}).`,
    );
  }
}
async function ledger(client, count = catalog.length) {
  const { rows } = await client.query(
    "select hash,created_at from drizzle.__drizzle_migrations order by created_at,id",
  );
  check(rows.length === count, "Unexpected applied migration count.");
  const plan = validateReleasePlan(catalog.slice(0, count), rows);
  check(plan.pendingCount === 0, "Applied journal differs from original SQL hashes/timestamps.");
  return rows;
}
async function invariants(client) {
  const audit = readFileSync(join(root, "scripts/sql/business-invariants-preflight.sql"), "utf8");
  check(
    (await client.query(audit)).rows.length === 0,
    "Business invariant audit found violations.",
  );
  const constraints = (
    await client.query(
      "select conname,convalidated from pg_constraint where connamespace='public'::regnamespace and conname like 'cf060_%'",
    )
  ).rows;
  check(
    constraints.length === 54 && constraints.every((entry) => entry.convalidated),
    "Business checks missing or unvalidated.",
  );
  check(
    (
      await client.query(
        "select 1 from pg_index i join pg_class t on t.oid=i.indrelid where t.relnamespace='public'::regnamespace and (not i.indisvalid or not i.indisready)",
      )
    ).rows.length === 0,
    "Invalid/not-ready index found.",
  );
  check(
    (
      await client.query(
        "select 1 from pg_constraint where conname='webhook_deliveries_webhook_org_fk' and convalidated and condeferrable and condeferred",
      )
    ).rows.length === 1,
    "Deferred webhook tenant relationship is absent.",
  );
  try {
    await client.query(
      "insert into clients(id,organization_id,name,status) values('cf083-invalid','cf083-org','Rejected','unsupported')",
    );
    throw new Error("Invalid status accepted.");
  } catch (error) {
    check(error.code === "23514", "Expected database check rejection.");
  }
}
async function preserved(client) {
  const { rows } = await client.query(`select
    (select count(*)::int from tasks where id='cf083-task' and title='Preserved task') as tasks,
    (select count(*)::int from task_assignees where task_id='cf083-task' and user_id='cf083-user') as assignments,
    (select last_value::int from manual_invoice_counters where organization_id='cf083-org') as counter,
    (select count(*)::int from manual_invoice_numbers where invoice_id='cf083-invoice' and number='INV-0042') as numbers,
    (select count(*)::int from usage_counters where id='cf083-usage' and used_value=7 and period_end='2026-02-01') as usage,
    (select count(*)::int from session where id='cf083-session' and sso_organization_id is null and sso_provider_key is null) as sessions,
    (select count(*)::int from two_factor where id='cf083-two-factor' and failed_verification_count=0 and locked_until is null) as factors`);
  check(
    JSON.stringify(rows[0]) ===
      JSON.stringify({
        tasks: 1,
        assignments: 1,
        counter: 42,
        numbers: 1,
        usage: 1,
        sessions: 1,
        factors: 1,
      }),
    "Upgrade lost data or missed an expected backfill/default.",
  );
  const invoice = (
    await client.query(
      "select amount_due_cents,amount_paid_cents,status,client_id from invoices where id='cf083-invoice'",
    )
  ).rows[0];
  check(
    invoice?.amount_due_cents === 1200 &&
      invoice.amount_paid_cents === 0 &&
      invoice.status === "draft" &&
      invoice.client_id === "cf083-client",
    "Historical invoice values changed.",
  );
  check(
    (
      await client.query(`select 1 from projects p
    join clients c on c.id=p.client_id and c.organization_id=p.organization_id
    join organization_memberships m on m.organization_id=p.organization_id
    join public."user" u on u.id=m.user_id
    where p.id='cf083-project' and c.id='cf083-client' and m.status='active'
    and u.id='cf083-user' and u.email='fixture@example.invalid'`)
    ).rows.length === 1,
    "Historical tenant/account relationships changed.",
  );
  check(
    (
      await client.query(
        "select 1 from task_attachments where id='cf104-legacy' and storage_key='legacy/unverified' and upload_intent_id is null and resource_type is null",
      )
    ).rows.length === 1,
    "Legacy task attachment was removed or assigned invented ownership.",
  );
}
async function schemaFingerprint(client) {
  const queries = [
    "select table_name,column_name,data_type,is_nullable,column_default from information_schema.columns where table_schema='public' order by table_name,ordinal_position",
    "select t.relname,c.conname,c.convalidated,c.condeferrable,c.condeferred,pg_get_constraintdef(c.oid) as definition from pg_constraint c join pg_class t on t.oid=c.conrelid where c.connamespace='public'::regnamespace order by t.relname,c.conname",
    "select tablename,indexname,indexdef from pg_indexes where schemaname='public' order by tablename,indexname",
    "select p.proname,pg_get_functiondef(p.oid) as definition from pg_proc p where p.pronamespace='public'::regnamespace order by p.proname,p.oid::regprocedure::text",
  ];
  const result = [];
  for (const query of queries) result.push((await client.query(query)).rows);
  return JSON.stringify(result);
}
export async function runMigrationSmoke() {
  const port = smokePort();
  // Fail if an added driver could silently change drizzle-kit's priority order.
  for (const alternative of ["pg", "postgres", "@vercel/postgres"]) {
    let installed = false;
    try {
      require.resolve(alternative);
      installed = true;
    } catch {
      /* absent */
    }
    check(!installed, "Review migration driver selection after dependency changes.");
  }
  mkdirSync(join(root, "test-results"), { recursive: true });
  const proxy = await localProxy(port);
  neonConfig.webSocketConstructor = ws;
  neonConfig.wsProxy = () => `127.0.0.1:${proxy.port}`;
  neonConfig.useSecureWebSocket = false;
  neonConfig.forceDisablePgSSL = true;
  neonConfig.pipelineConnect = false;
  neonConfig.poolQueryViaFetch = false;
  const url = (database) =>
    `postgresql://cf083:cf083-test-only@127.0.0.1:${port}/${database}?sslmode=disable`;
  const admin = new Client(url("postgres"));
  const databases = [];
  const directory = mkdtempSync(join(root, "test-results/cf083-smoke-"));
  let client;
  let freshSchema;
  try {
    await admin.connect();
    check(
      (await admin.query("select current_user as role")).rows[0].role === "cf083",
      "Use the isolated CI PostgreSQL role.",
    );
    for (const scenario of ["fresh", "upgrade", "recovery"]) {
      const name = `cf083_${randomUUID().replaceAll("-", "")}`;
      await admin.query(`CREATE DATABASE ${ownedDatabase(name)}`);
      databases.push(name);
      client = new Client(url(name));
      await client.connect();
      check(
        (
          await client.query(
            "select count(*)::int as n from pg_tables where schemaname in ('public','drizzle')",
          )
        ).rows[0].n === 0,
        "Smoke database must start empty.",
      );
      const history = join(directory, scenario);
      mkdirSync(join(history, "meta"), { recursive: true });
      for (const entry of catalog)
        copyFileSync(join(root, "drizzle", `${entry.tag}.sql`), join(history, `${entry.tag}.sql`));
      const config = join(directory, `${scenario}.config.ts`);
      writeFileSync(
        config,
        `export default { dialect: "postgresql", out: ${JSON.stringify(history)}, dbCredentials: { url: process.env.DATABASE_URL } };\n`,
      );
      writeFileSync(join(directory, "empty.env"), "");
      const historyCount = scenario === "fresh" ? catalog.length : 30;
      writeFileSync(
        join(history, "meta/_journal.json"),
        JSON.stringify({ ...journal, entries: journal.entries.slice(0, historyCount) }),
      );
      await migrate(config, url(name), proxy.port);
      await ledger(client, historyCount);
      if (scenario !== "fresh") {
        await client.query(
          readFileSync(join(root, "tests/fixtures/migrations/upgrade-0029.sql"), "utf8"),
        );
        if (scenario === "recovery") {
          // Deliberately violate a rule introduced by the final migration. The
          // upgrade transaction must roll back earlier pending DDL/backfills too.
          await client.query("update clients set status='unsupported' where id='cf083-client'");
        }
        writeFileSync(join(history, "meta/_journal.json"), JSON.stringify(journal));
        if (scenario === "recovery") {
          await migrate(config, url(name), proxy.port, true);
          await ledger(client, 30);
          check(
            (await client.query("select to_regclass('public.manual_invoice_counters') as name"))
              .rows[0].name === null,
            "Failed pending upgrade left earlier DDL committed.",
          );
          check(
            (await client.query("select status from clients where id='cf083-client'")).rows[0]
              .status === "unsupported",
            "Failure silently repaired/dropped historical data.",
          );
          check(
            (
              await client.query(
                "select used_value,period_end::text as finish from usage_counters where id='cf083-usage'",
              )
            ).rows[0].finish === "2026-01-31 23:59:59.999",
            "Failed upgrade left data backfill committed.",
          );
          // An explicit reviewed correction in synthetic data, then fix forward.
          await client.query("update clients set status='active' where id='cf083-client'");
        }
        await migrate(config, url(name), proxy.port);
        await preserved(client);
      } else {
        await client.query(
          "insert into organizations(id,name,slug) values('cf083-org','Fresh fixture','fresh-fixture')",
        );
      }
      await ledger(client);
      await invariants(client);
      const fingerprint = await schemaFingerprint(client);
      if (scenario === "fresh") freshSchema = fingerprint;
      else
        check(fingerprint === freshSchema, "Upgraded schema differs from the fresh installation.");
      // Re-running the canonical command must not duplicate journal/data.
      await migrate(config, url(name), proxy.port);
      await ledger(client);
      if (scenario !== "fresh") await preserved(client);
      await client.end();
      client = undefined;
      console.log(
        `Migration smoke ${scenario}: passed (${catalog.length} journal entries, Neon WebSocket driver).`,
      );
    }
  } finally {
    if (client) await client.end();
    try {
      for (const name of databases)
        await admin.query(`DROP DATABASE ${ownedDatabase(name)} WITH (FORCE)`);
    } finally {
      await admin.end();
      await proxy.close();
      // Only the exact directory allocated by this invocation is removable.
      check(
        dirname(directory) === join(root, "test-results") &&
          /^cf083-smoke-/.test(directory.split(/[\\/]/).pop()),
        "Unexpected smoke cleanup path.",
      );
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await runMigrationSmoke();
  } catch (error) {
    // All fixture SQL is synthetic. Still avoid dumping connection strings,
    // driver objects or arbitrary database errors into CI output.
    console.error(
      `Migration smoke failed: ${
        error.code
          ? `SQLSTATE ${String(error.code)
              .replace(/[^A-Z0-9]/g, "")
              .slice(0, 5)}`
          : error.message
      }`,
    );
    process.exitCode = 1;
  }
}
