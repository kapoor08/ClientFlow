import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  cpSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  rmSync,
  createWriteStream,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runDatabaseTests } from "../database-tests/run.mjs";
import { seedCriticalDatabase } from "./seed.mjs";
import { assertE2EOptIn, e2eArguments } from "../e2e/options.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
/** @param {Record<string, string | undefined>} [env] */
export function assertCriticalOptIn(env = process.env) {
  if (env.CLIENTFLOW_CRITICAL_TESTS !== "1")
    throw new Error("Opt in to isolated critical browser tests.");
}
/** @param {{suite?: "critical" | "e2e" | "quality", args?: string[], operation?: () => Promise<void>}} [options] */
export async function runCriticalTests(options = {}) {
  const e2e = options.suite === "e2e";
  const quality = options.suite === "quality";
  if (quality) {
    if (process.env.CLIENTFLOW_QUALITY_TESTS !== "1")
      throw new Error("Opt in to isolated production quality measurements.");
    if (!options.operation || options.args?.length)
      throw new Error(
        "Quality measurements require an owned server operation and no browser overrides.",
      );
  } else if (e2e) assertE2EOptIn();
  else assertCriticalOptIn();
  const args = e2e ? e2eArguments(options.args || []) : [];
  console.log(
    e2e
      ? "Provisioning the disposable E2E database."
      : "Provisioning the disposable critical-test database.",
  );
  // The database helper accepts only the fixed disposable localhost credentials.
  process.env.CLIENTFLOW_DATABASE_TESTS = "1";
  process.env.CLIENTFLOW_DATABASE_TEST_PORT =
    (quality
      ? process.env.CLIENTFLOW_QUALITY_DB_PORT
      : e2e
        ? process.env.CLIENTFLOW_E2E_DB_PORT
        : process.env.CLIENTFLOW_CRITICAL_DB_PORT) || "5432";
  await runDatabaseTests(async ({ databaseUrl, httpEndpoint }) => {
    console.log("Seeding synthetic critical-test records.");
    await seedCriticalDatabase(databaseUrl, {
      platformMfaSecret: "cf087-disposable-auth-secret-with-at-least-32-characters",
    });
    if (quality) {
      const { seedPublicPlans } = await import("../quality/seed.mjs");
      await seedPublicPlans(databaseUrl);
    }
    const directory = mkdtempSync(join(root, "test-results/cf087-app-"));
    const authPath = join(directory, "e2e-auth-state.json");
    const serverLog = createWriteStream(join(directory, "next.log"));
    let server;
    try {
      // Run byte-identical app sources in an owned project without .env files,
      // saved auth state or generated output from the user's working app.
      for (const name of [
        "app",
        "components",
        "config",
        "constants",
        "core",
        "data",
        "db",
        "emails",
        "hooks",
        "lib",
        "providers",
        "public",
        "schemas",
        "server",
        "shared",
        "utils",
      ])
        if (existsSync(join(root, name)))
          cpSync(join(root, name), join(directory, name), {
            recursive: true,
            filter: (source) => !source.split(/[\\/]/).pop().startsWith(".env"),
          });
      for (const name of [
        "package.json",
        "tsconfig.json",
        "next.config.ts",
        "postcss.config.mjs",
        "middleware.ts",
        "instrumentation.ts",
        "components.json",
      ])
        if (existsSync(join(root, name))) copyFileSync(join(root, name), join(directory, name));
      const identity = randomUUID();
      console.log("Starting the isolated application.");
      const identityPath = `/__cf087_${identity}.txt`;
      writeFileSync(join(directory, "public", identityPath.slice(1)), identity);
      const env = {};
      for (const key of [
        "PATH",
        "Path",
        "PATHEXT",
        "SystemRoot",
        "WINDIR",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "HOME",
        "LOCALAPPDATA",
        "APPDATA",
        "COMSPEC",
        "NUMBER_OF_PROCESSORS",
      ])
        if (process.env[key]) env[key] = process.env[key];
      Object.assign(env, {
        NODE_ENV: quality ? "production" : "development",
        // Neon derives an HTTP hostname from this URL. A numeric host becomes
        // api.0.0.1, which Next rejects before the test transport can route it.
        DATABASE_URL: databaseUrl.replace("@127.0.0.1:", "@localhost:"),
        NEON_DATABASE_URL: databaseUrl.replace("@127.0.0.1:", "@localhost:"),
        CLIENTFLOW_CRITICAL_TESTS: "1",
        CLIENTFLOW_CRITICAL_IDENTITY: identity,
        CLIENTFLOW_DATABASE_HTTP_ENDPOINT: httpEndpoint,
        BETTER_AUTH_SECRET: "cf087-disposable-auth-secret-with-at-least-32-characters",
        BETTER_AUTH_URL: "http://127.0.0.1:3187",
        NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3187",
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: "",
        TURNSTILE_SECRET_KEY: "",
        NEXT_PUBLIC_POSTHOG_KEY: "",
        UPSTASH_REDIS_REST_URL: quality ? "https://redis.example.invalid" : "",
        UPSTASH_REDIS_REST_TOKEN: quality ? "quality-fixture-placeholder" : "",
        NEXT_TELEMETRY_DISABLED: "1",
        NODE_OPTIONS: `--import=${pathToFileURL(join(root, "scripts/critical-tests/transport.mjs")).href}`,
      });
      if (quality) {
        Object.assign(env, {
          EMAIL_FROM: "quality@example.invalid",
          RESEND_API_KEY: "re_ci_dummy",
          RESEND_WEBHOOK_SECRET: "whsec_ci_dummy",
          STRIPE_SECRET_KEY: "sk_test_ci_dummy",
          STRIPE_WEBHOOK_SECRET: "whsec_ci_dummy",
          CRON_SECRET: "quality-fixture-cron-placeholder",
        });
        console.log("Building byte-identical application sources for production measurements.");
        const build = spawn(
          process.execPath,
          [join(root, "node_modules/next/dist/bin/next"), "build", directory, "--webpack"],
          { cwd: directory, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
        );
        build.stdout.pipe(serverLog, { end: false });
        build.stderr.pipe(serverLog, { end: false });
        const code = await new Promise((ok, fail) => {
          build.once("error", fail);
          build.once("close", ok);
        });
        if (code !== 0)
          throw new Error(
            "Isolated production build failed; no quality measurement was established.",
          );
      }
      server = spawn(
        process.execPath,
        [
          join(root, "node_modules/next/dist/bin/next"),
          quality ? "start" : "dev",
          directory,
          ...(quality ? [] : ["--webpack"]),
          "--hostname",
          "127.0.0.1",
          "--port",
          "3187",
        ],
        { cwd: directory, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
      );
      server.stdout.pipe(serverLog);
      server.stderr.pipe(serverLog);
      const deadline = Date.now() + 240000;
      let ready = false;
      while (Date.now() < deadline && server.exitCode === null) {
        try {
          const response = await fetch(`http://127.0.0.1:3187${identityPath}`, {
            signal: AbortSignal.timeout(10000),
          });
          if (response.status === 200 && (await response.text()) === identity) {
            ready = true;
            break;
          }
        } catch {
          /* startup/compile */
        }
        await new Promise((ok) => setTimeout(ok, 500));
      }
      if (!ready) throw new Error("Isolated application did not become ready.");
      console.log("Compiling anonymous application entry points.");
      // Compile real entry points before browser assertion deadlines start.
      // These anonymous reads establish no session and create no records.
      for (const path of quality
        ? ["/", "/pricing", "/features", "/about", "/contact"]
        : ["/auth/sign-in", "/api/auth/get-session", "/clients"]) {
        const response = await fetch(`http://127.0.0.1:3187${path}`, {
          redirect: "manual",
          signal: AbortSignal.timeout(180000),
        });
        await response.arrayBuffer();
        if (!(quality ? [200] : [200, 302, 303, 307, 308]).includes(response.status))
          throw new Error("Isolated application entry point failed to compile.");
      }
      if (quality) {
        console.log("CF092_READY");
        await options.operation();
        return;
      }
      const child = spawn(
        process.execPath,
        [
          join(root, "node_modules/@playwright/test/cli.js"),
          "test",
          e2e ? "--config=playwright.config.ts" : "--config=playwright.critical.config.ts",
          ...args,
        ],
        {
          cwd: root,
          windowsHide: true,
          stdio: "inherit",
          env: {
            ...env,
            CLIENTFLOW_CRITICAL_APP_NAME: directory.split(/[\\/]/).pop(),
            CLIENTFLOW_E2E_TESTS: e2e ? "1" : "",
            PLAYWRIGHT_CHROMIUM_EXECUTABLE: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "",
          },
        },
      );
      const code = await new Promise((ok, fail) => {
        child.once("error", fail);
        child.once("close", ok);
      });
      if (code !== 0)
        throw new Error(
          e2e ? "Isolated E2E suite failed." : "Isolated critical browser gate failed.",
        );
    } finally {
      if (server && server.exitCode === null) {
        if (process.platform === "win32") {
          const stop = spawn("taskkill", ["/PID", String(server.pid), "/T", "/F"], {
            windowsHide: true,
            stdio: "ignore",
          });
          await new Promise((ok) => {
            stop.once("error", ok);
            stop.once("close", ok);
          });
        } else server.kill();
        await new Promise((ok) => {
          server.once("close", ok);
          setTimeout(ok, 10000);
        });
      }
      serverLog.end();
      if (
        dirname(directory) !== join(root, "test-results") ||
        !/^cf087-app-/.test(directory.split(/[\\/]/).pop())
      )
        throw new Error("Unexpected application cleanup path.");
      // Auth state never survives normal teardown, including debug retention.
      rmSync(authPath, { force: true });
      // Explicit debug opt-in retains logs privately; source copies contain
      // only synthetic config/data and no session state. CI artifacts omit them.
      if (!process.env.CLIENTFLOW_KEEP_CRITICAL_APP)
        rmSync(directory, { recursive: true, force: true });
    }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await runCriticalTests();
  } catch (error) {
    console.error("Isolated critical browser gate failed; inspect its private test log.");
    // Targets and inputs are guarded synthetic fixtures. Omit SQL parameters,
    // nested driver causes and stacks; retain the stage failure for diagnosis.
    console.error(error instanceof Error ? error.message : "Unknown fixture failure.");
    process.exitCode = 1;
  }
}
