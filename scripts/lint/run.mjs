import { ESLint } from "eslint";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateLint } from "./policy.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const directory = resolve(root, "test-results/lint");
try {
  mkdirSync(directory, { recursive: true });
  rmSync(resolve(directory, "policy-report.json"), { force: true });
  if (process.argv.length !== 2)
    throw new Error(
      "npm run lint accepts no scope or rule overrides; use lint:raw for focused diagnostics.",
    );
  const eslint = new ESLint({ cwd: root });
  const results = await eslint.lintFiles(["."]);
  const budget = JSON.parse(
    readFileSync(resolve(root, "scripts/lint/warning-budget.json"), "utf8"),
  );
  const report = evaluateLint(results, budget, root);
  const formatter = await eslint.loadFormatter("stylish");
  const diagnostics = formatter.format(results);
  if (diagnostics) console.log(diagnostics);
  console.log(
    `Lint policy: ${report.files} files, ${report.errors} errors, ${report.warnings} reviewed warnings, ${report.violations.length} budget changes.`,
  );
  for (const row of report.violations)
    console.error(
      `${row.scope}: expected ${row.allowed}, found ${row.found}. Remove new warnings; reduce stale budgets after fixes.`,
    );
  writeFileSync(resolve(directory, "policy-report.json"), JSON.stringify(report, null, 2) + "\n");
  process.exitCode = report.passed ? 0 : 1;
} catch (error) {
  writeFileSync(
    resolve(directory, "policy-report.json"),
    JSON.stringify({ passed: false, status: "unavailable" }) + "\n",
  );
  console.error(error.message);
  process.exitCode = 2;
}
