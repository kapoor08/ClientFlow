import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { criticalFiles, isProductionSource, metrics, minimum } from "./policy.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
function git(args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true });
  if (result.status !== 0)
    throw new Error("Coverage comparison could not read the requested Git history.");
  return result.stdout;
}
export function changedSources(base = process.env.COVERAGE_BASE_SHA) {
  if (base && !/^[a-f0-9]{40,64}$/.test(base))
    throw new Error("Coverage base must be a full commit SHA.");
  let files;
  if (base) {
    const target = /^0+$/.test(base) ? git(["hash-object", "-t", "tree", "--stdin"]).trim() : base;
    files = git(["diff", "--name-only", "--diff-filter=ACMR", "-z", target, "HEAD"]).split("\0");
  } else {
    files = [
      ...git(["diff", "HEAD", "--name-only", "--diff-filter=ACMR", "-z"]).split("\0"),
      ...git(["ls-files", "--others", "--exclude-standard", "-z"]).split("\0"),
    ];
  }
  return [...new Set(files.filter(isProductionSource))].sort();
}
/** @param {Record<string, any>} summary @param {string[]} changed @param {string} [directory] */
export function coverageReport(summary, changed, directory = root) {
  const files = new Map();
  for (const [path, data] of Object.entries(summary)) {
    if (path === "total") continue;
    const name = relative(directory, resolve(directory, path)).replaceAll("\\", "/");
    files.set(name, data);
  }
  for (const file of [...criticalFiles, ...changed]) {
    const data = files.get(file);
    if (!data) {
      if (criticalFiles.includes(file)) throw new Error(`Coverage data missing for ${file}.`);
      continue;
    }
    for (const metric of metrics) {
      const value = data[metric];
      if (
        !value ||
        !Number.isFinite(value.pct) ||
        value.pct < 0 ||
        value.pct > 100 ||
        !Number.isFinite(value.total) ||
        !Number.isFinite(value.covered) ||
        value.total < 0 ||
        value.covered < 0 ||
        value.covered > value.total
      )
        throw new Error(`Invalid ${metric} coverage for ${file}.`);
      const fraction = value.total === 0 ? 100 : (value.covered / value.total) * 100;
      if (
        !Number.isInteger(value.total) ||
        !Number.isInteger(value.covered) ||
        Math.abs(value.pct - fraction) > 0.011
      )
        throw new Error(`Inconsistent ${metric} coverage for ${file}.`);
    }
  }
  const critical = criticalFiles.map((file) => ({
    file,
    budget: minimum,
    measured: files.get(file),
  }));
  const violations = critical.flatMap((row) =>
    metrics
      .filter((metric) => row.measured[metric].pct < minimum[metric])
      .map((metric) => ({
        file: row.file,
        metric,
        minimum: minimum[metric],
        measured: row.measured[metric].pct,
      })),
  );
  return {
    scope:
      "Unit instrumentation; percentages do not establish database, browser or provider correctness.",
    critical,
    violations,
    changedModules: changed.map((file) => ({
      file,
      budget: criticalFiles.includes(file) ? "critical" : "report-only",
      status: files.has(file) ? "measured" : "no-instrumentation-data",
      measured: files.get(file) ?? null,
      unexecuted:
        files.has(file) &&
        files.get(file).statements.covered === 0 &&
        files.get(file).statements.total > 0,
    })),
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const summary = JSON.parse(
      readFileSync(resolve(root, "coverage/unit/coverage-summary.json"), "utf8"),
    );
    const report = coverageReport(summary, changedSources());
    writeFileSync(
      resolve(root, "coverage/unit/changed-modules.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    if (report.violations.length)
      throw new Error(
        "A critical production module is below its measured coverage budget; see changed-modules.json.",
      );
    console.log(
      `Critical budgets passed for ${report.critical.length} modules; reported ${report.changedModules.length} changed modules (${report.changedModules.filter((row) => row.unexecuted).length} unexecuted).`,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
