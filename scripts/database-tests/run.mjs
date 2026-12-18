import { Client, neonConfig } from "@neondatabase/serverless";
import ws from "ws";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, mkdirSync, mkdtempSync, copyFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baselineEnvironment } from "../verification/snapshot.mjs";
import { localProxy, migrate, ownedDatabase, smokePort } from "../migration-smoke/run.mjs";
import { startHttpGateway } from "./http-gateway.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** @param {Record<string, string | undefined>} [env] */
export function databaseTestPort(env = process.env) {
  if (env.CLIENTFLOW_DATABASE_TESTS !== "1")
    throw new Error("Opt in to disposable database tests.");
  return smokePort({
    CLIENTFLOW_MIGRATION_SMOKE: "1",
    CLIENTFLOW_MIGRATION_TEST_PORT: env.CLIENTFLOW_DATABASE_TEST_PORT || "5432",
  });
}
/**
 * @param {(target: {databaseUrl: string, httpEndpoint: string}) => Promise<void>} [operation]
 * @param {{transactions?: boolean, timezone?: string}} [options]
 */
export async function runDatabaseTests(operation, options = {}) {
  if (
    options.timezone &&
    (!options.transactions ||
      !["UTC", "Asia/Kolkata", "America/Los_Angeles"].includes(options.timezone))
  )
    throw new Error("Timezone checks require a supported local transaction timezone.");
  const port = databaseTestPort();
  mkdirSync(join(root, "test-results"), { recursive: true });
  const directory = mkdtempSync(join(root, "test-results/cf083-smoke-"));
  const proxy = await localProxy(port);
  neonConfig.webSocketConstructor = ws;
  neonConfig.wsProxy = () => `127.0.0.1:${proxy.port}`;
  neonConfig.useSecureWebSocket = false;
  neonConfig.forceDisablePgSSL = true;
  neonConfig.pipelineConnect = false;
  neonConfig.poolQueryViaFetch = false;
  const name = `cf083_${randomUUID().replaceAll("-", "")}`;
  const url = (database) =>
    `postgresql://cf083:cf083-test-only@127.0.0.1:${port}/${database}?sslmode=disable`;
  const admin = new Client(url("postgres"));
  let created = false,
    gateway;
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE ${ownedDatabase(name)}`);
    created = true;
    const history = join(directory, "history");
    mkdirSync(join(history, "meta"), { recursive: true });
    const journal = JSON.parse(readFileSync(join(root, "drizzle/meta/_journal.json"), "utf8"));
    for (const entry of journal.entries) {
      if (!/^\d{4}_[A-Za-z0-9_]+$/.test(entry.tag)) throw new Error("Invalid migration catalog.");
      copyFileSync(join(root, "drizzle", `${entry.tag}.sql`), join(history, `${entry.tag}.sql`));
    }
    copyFileSync(join(root, "drizzle/meta/_journal.json"), join(history, "meta/_journal.json"));
    const config = join(directory, "fresh.config.ts");
    writeFileSync(
      config,
      `export default {dialect:"postgresql",out:${JSON.stringify(history)},dbCredentials:{url:process.env.DATABASE_URL}};\n`,
    );
    writeFileSync(join(directory, "empty.env"), "");
    await migrate(config, url(name), proxy.port);
    gateway = await startHttpGateway(url(name));
    if (operation) {
      await operation({ databaseUrl: url(name), httpEndpoint: gateway.endpoint });
      return;
    }
    // The worker receives fixed isolated target variables, never loaded .env.
    // Its real application db module creates its own real Neon HTTP client.
    const child = spawn(
      process.execPath,
      [
        join(root, "node_modules/vitest/vitest.mjs"),
        "run",
        "--config",
        options.transactions ? "vitest.transactions.config.ts" : "vitest.database.config.ts",
        ...(options.timezone
          ? [
              "tests/integration/idempotency.test.ts",
              "tests/integration/history-pagination.test.ts",
              "tests/integration/utc-storage.test.ts",
            ]
          : []),
      ],
      {
        cwd: root,
        windowsHide: true,
        stdio: "inherit",
        env: {
          ...baselineEnvironment(process.env),
          BETTER_AUTH_SECRET: "cf083-disposable-fixture-only-secret-not-for-deployment",
          BETTER_AUTH_URL: "http://localhost:3000",
          NEXT_PUBLIC_APP_URL: "http://localhost:3000",
          EMAIL_FROM: "ci@example.com",
          RESEND_API_KEY: "re_ci_dummy",
          STRIPE_SECRET_KEY: "sk_test_ci_dummy",
          STRIPE_PLAN_ENCRYPTION_KEY: "11".repeat(32),
          DATABASE_URL: url(name),
          NEON_DATABASE_URL: url(name),
          CLIENTFLOW_DATABASE_TESTS: "1",
          CLIENTFLOW_DATABASE_TEST_NAME: name,
          CLIENTFLOW_DATABASE_HTTP_ENDPOINT: gateway.endpoint,
          CLIENTFLOW_DATABASE_WS_PROXY_PORT: String(proxy.port),
          CLIENTFLOW_TRANSACTION_TESTS: options.transactions ? "1" : "",
          CLIENTFLOW_TRANSACTION_TEST_LOCAL: options.transactions ? "1" : "",
          CLIENTFLOW_TRANSACTION_TEST_DATABASE_URL: options.transactions ? url(name) : "",
          CLIENTFLOW_TRANSACTION_TEST_TIMEZONE: options.timezone || "",
          NODE_OPTIONS: options.transactions
            ? `--import=${pathToFileURL(join(root, "scripts/database-tests/runtime.mjs")).href}`
            : "",
          DRIZZLE_LOG_QUERIES: "0",
          CI: "true",
        },
      },
    );
    const code = await new Promise((ok, fail) => {
      child.once("error", fail);
      child.once("close", ok);
    });
    if (code !== 0) throw new Error("Application database integration tests failed.");
    console.log(JSON.stringify({ scope: "owned-local-database", transport: gateway.stats() }));
  } finally {
    if (gateway) await gateway.close();
    try {
      if (created) await admin.query(`DROP DATABASE ${ownedDatabase(name)} WITH (FORCE)`);
    } finally {
      await admin.end();
      await proxy.close();
      if (
        dirname(directory) !== join(root, "test-results") ||
        !/^cf083-smoke-/.test(directory.split(/[\\/]/).pop())
      )
        throw new Error("Unexpected database-test cleanup path.");
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (
      args.length > 1 ||
      (args.length === 1 && !["--transactions", "--timezones"].includes(args[0]))
    )
      throw new Error("Only local --transactions or --timezones suite selectors are supported.");
    if (args[0] === "--timezones") {
      for (const timezone of ["UTC", "Asia/Kolkata", "America/Los_Angeles"]) {
        console.log(`Transaction timezone regressions: ${timezone}`);
        await runDatabaseTests(undefined, { transactions: true, timezone });
      }
    } else await runDatabaseTests(undefined, { transactions: args[0] === "--transactions" });
  } catch {
    console.error(
      "Disposable application database test run failed. No application database credentials were selected.",
    );
    process.exitCode = 1;
  }
}
