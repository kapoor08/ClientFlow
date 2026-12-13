import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export async function proveCoverageGate() {
  mkdirSync(join(root, "test-results"), { recursive: true });
  const directory = mkdtempSync(join(root, "test-results/cf089-probe-"));
  const target = "server/outbox/worker.ts";
  const results = join(directory, "tests.json");
  writeFileSync(
    join(directory, "config.ts"),
    `import base from '../../vitest.coverage.config'; export default {...base,test:{...base.test,include:['tests/unit/idempotency-fingerprint.test.ts'],coverage:{...base.test.coverage,include:[${JSON.stringify(target)}],reportsDirectory:${JSON.stringify(join(directory, "coverage"))},reporter:['json-summary'],thresholds:{${JSON.stringify(target)}:{lines:90,statements:90,branches:80,functions:90}}}}};`,
  );
  try {
    const child = spawn(
      process.execPath,
      [
        join(root, "node_modules/vitest/vitest.mjs"),
        "run",
        "--config",
        join(directory, "config.ts"),
        "--reporter=json",
        `--outputFile=${results}`,
      ],
      {
        cwd: root,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, CI: "true" },
      },
    );
    let output = "";
    child.stdout.on("data", (value) => {
      output += value;
    });
    child.stderr.on("data", (value) => {
      output += value;
    });
    const code = await new Promise((ok, fail) => {
      child.once("error", fail);
      child.once("close", ok);
    });
    const report = JSON.parse(readFileSync(results, "utf8"));
    const cases = report.testResults.flatMap((suite) => suite.assertionResults || []);
    const coverage = JSON.parse(
      readFileSync(join(directory, "coverage/coverage-summary.json"), "utf8"),
    );
    const measured = Object.entries(coverage).find(([path]) =>
      path.replaceAll("\\", "/").endsWith(target),
    )?.[1];
    if (
      code !== 1 ||
      !cases.length ||
      cases.some((test) => test.status !== "passed") ||
      !measured ||
      !Number.isFinite(measured.lines.pct) ||
      measured.lines.pct >= 90 ||
      measured.lines.total < 1 ||
      !output.includes("does not meet") ||
      !output.includes("threshold")
    )
      throw new Error(
        "Coverage probe failed to demonstrate a budget rejection with passing behavioral tests.",
      );
    console.log(
      `Coverage negative probe: ${cases.length} tests passed; the omitted critical module failed its budget as required.`,
    );
  } finally {
    if (
      dirname(directory) !== join(root, "test-results") ||
      !/^cf089-probe-/.test(directory.split(/[\\/]/).pop())
    )
      throw new Error("Unexpected coverage probe cleanup path.");
    rmSync(directory, { recursive: true, force: true });
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await proveCoverageGate();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
