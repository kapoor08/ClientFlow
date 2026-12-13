import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { baselineEnvironment } from "./snapshot.mjs";
import { databaseTestPort } from "../database-tests/run.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = join(root, "test-results/verification/test-all-local.json");
async function main() {
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(
    output,
    JSON.stringify({ version: 1, passed: false, startedAt: new Date().toISOString(), stages: [] }) +
      "\n",
  );
  if (process.argv.length !== 2)
    throw new Error("The complete local test run accepts no filters or overrides.");
  const port = databaseTestPort(); // Fail before expensive work if local DB opt-in is missing.
  const env = {
    ...baselineEnvironment(process.env),
    BETTER_AUTH_SECRET: "local-test-fixture-placeholder-secret-never-for-deployment",
    BETTER_AUTH_URL: "http://localhost:3000",
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    EMAIL_FROM: "ci@example.com",
    RESEND_API_KEY: "re_ci_dummy",
    STRIPE_SECRET_KEY: "sk_test_ci_dummy",
    DATABASE_URL: `postgresql://cf083:cf083-test-only@127.0.0.1:${port}/postgres?sslmode=disable`,
    CLIENTFLOW_DATABASE_TESTS: "1",
    CLIENTFLOW_DATABASE_TEST_PORT: String(port),
    // Executing this checkout already trusts its source. Scope Git's ownership
    // allowance to this exact root and this child process; never change global
    // Git configuration or trust arbitrary repositories after a user switch.
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "safe.directory",
    GIT_CONFIG_VALUE_0: root,
  };
  env.NEON_DATABASE_URL = env.DATABASE_URL;
  const stages = [
    [
      "unit-coverage",
      [
        "node_modules/vitest/vitest.mjs",
        "run",
        "--config",
        "vitest.coverage.config.ts",
        "--reporter=default",
        "--reporter=json",
        "--outputFile=test-results/verification/all-unit.json",
      ],
    ],
    ["application-database", ["scripts/database-tests/run.mjs"]],
    ["postgres-transactions", ["scripts/database-tests/run.mjs", "--transactions"]],
  ];
  const report = {
    version: 1,
    scope:
      "unit coverage and disposable PostgreSQL; Redis, browser and native/provider checks are separate",
    startedAt: new Date().toISOString(),
    node: process.versions.node,
    lockSha256: createHash("sha256")
      .update(readFileSync(join(root, "package-lock.json")))
      .digest("hex"),
    passed: false,
    stages: [],
  };
  mkdirSync(dirname(output), { recursive: true });
  const started = Date.now();
  for (const [name, args] of stages) {
    const before = Date.now();
    console.log(`Local test stage: ${name}`);
    const child = spawn(process.execPath, args, {
      cwd: root,
      env,
      windowsHide: true,
      stdio: "inherit",
    });
    const exitCode = await new Promise((ok, fail) => {
      child.once("error", fail);
      child.once("close", ok);
    });
    report.stages.push({
      name,
      command: ["node", ...args],
      exitCode,
      seconds: (Date.now() - before) / 1000,
    });
    report.seconds = (Date.now() - started) / 1000;
    report.passed = exitCode === 0 && report.stages.length === stages.length;
    writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
    if (exitCode !== 0) throw new Error(`Local test stage failed: ${name}.`);
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Local tests failed.");
  process.exitCode = 1;
});
