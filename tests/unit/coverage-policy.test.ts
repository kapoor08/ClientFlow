// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { criticalFiles, metrics, minimum, thresholds } from "../../scripts/coverage/policy.mjs";
import { coverageReport, changedSources } from "../../scripts/coverage/report.mjs";
const metric = (pct = 100) => ({ pct, total: 100, covered: pct });
function summary() {
  return Object.fromEntries(
    criticalFiles.map((file) => [
      resolve(file),
      Object.fromEntries(metrics.map((key) => [key, metric()])),
    ]),
  );
}
describe("CF-089 measured coverage policy", () => {
  it("uses independent per-file budgets on production code and reports changed-module debt", () => {
    const data = summary();
    data[resolve("server/uncovered.ts")] = Object.fromEntries(
      metrics.map((key) => [key, metric(0)]),
    );
    const report = coverageReport(data, ["server/uncovered.ts"]);
    expect(report.critical).toHaveLength(criticalFiles.length);
    expect(report.changedModules[0]).toMatchObject({ budget: "report-only", unexecuted: true });
    expect(thresholds).toEqual(Object.fromEntries(criticalFiles.map((file) => [file, minimum])));
    expect(minimum).toEqual({ statements: 90, branches: 80, functions: 90, lines: 90 });
  });
  it("fails missing, malformed or below-budget critical measurements", () => {
    for (const key of metrics) {
      const data = summary();
      data[resolve(criticalFiles[0])][key] = metric(minimum[key] - 1);
      expect(coverageReport(data, []).violations).toEqual([
        { file: criticalFiles[0], metric: key, minimum: minimum[key], measured: minimum[key] - 1 },
      ]);
    }
    const missing = summary();
    delete missing[resolve(criticalFiles[0])];
    expect(() => coverageReport(missing, [])).toThrow("missing");
    expect(coverageReport(summary(), ["server/not-reported.ts"]).changedModules[0]).toMatchObject({
      status: "no-instrumentation-data",
      measured: null,
    });
    const invalid = summary();
    invalid[resolve(criticalFiles[0])].lines = metric(Number.NaN);
    expect(() => coverageReport(invalid, [])).toThrow("Invalid");
    const inconsistent = summary();
    inconsistent[resolve(criticalFiles[0])].lines.covered = 0;
    expect(() => coverageReport(inconsistent, [])).toThrow("Inconsistent");
  });
  it("rejects unsafe Git base selectors before executing Git", () => {
    for (const base of ["HEAD~1", "--output=public", "https://other.invalid", "abc"])
      expect(() => changedSources(base)).toThrow("full commit SHA");
  });
  it("runs coverage, changed reporting, a real negative probe and scoped artifact publication in CI", () => {
    const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
    for (const command of [
      "npm run test:coverage",
      "npm run coverage:report",
      "npm run coverage:prove",
    ])
      expect(workflow).toContain(`run: ${command}`);
    expect(workflow).toContain("path: coverage/unit/");
    // Scoped drill summaries are allowed; the report root must never be uploaded.
    expect(workflow).not.toMatch(/^\s*path:\s*test-results(?:\/(?:\*\*|\*)?)?\s*$/m);
    expect(workflow).toContain("COVERAGE_BASE_SHA:");
  });
});
