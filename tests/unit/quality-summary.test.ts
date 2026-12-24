// @vitest-environment node
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fixtureReports } from "../../scripts/quality/fixtures.mjs";
import { evaluateReports } from "../../scripts/quality/reports.mjs";
import { renderQualitySummary } from "../../scripts/quality/summary.mjs";

describe("public quality handoff evidence", () => {
  it.each(["mobile", "desktop"])("summarizes complete %s measurements", (profile) => {
    const result = evaluateReports(fixtureReports(profile), profile);
    const summary = renderQualitySummary(result, profile);
    expect(summary.passed).toBe(true);
    expect(summary.markdown).toContain("**PASSED**");
    expect(summary.markdown).toContain("| /contact | 100 | 0 | 0 | 0 | 0.000 |");
  });

  it("reports the failed median rather than the best repetition", () => {
    const reports = fixtureReports("mobile");
    [0.78, 1, 0.82].forEach((score, index) => {
      reports[index].categories.performance.score = score;
    });
    const result = evaluateReports(reports, "mobile");
    const summary = renderQualitySummary(result, "mobile");
    expect(summary.passed).toBe(false);
    expect(summary.markdown).toContain("| / | 82 | ");
    expect(summary.markdown).toContain("| / | categories:performance | 0.82 | >= 0.85 |");
    expect(summary.markdown).toContain("public-quality-mobile");
  });

  it("includes metric and pessimistic accessibility breaches", () => {
    const reports = fixtureReports("desktop");
    reports.forEach((report) => {
      report.audits["total-blocking-time"].numericValue = 700;
    });
    reports[0].audits["color-contrast"].score = 0;
    const summary = renderQualitySummary(evaluateReports(reports, "desktop"), "desktop");
    expect(summary.markdown).toContain("| / | total-blocking-time | 700 | <= 300 |");
    expect(summary.markdown).toContain("| / | color-contrast | 0 | >= 1 |");
  });

  it.each(["missing", "duplicate", "profile", "threshold", "false-pass", "raw-text"])(
    "rejects incomplete or inconsistent %s evidence",
    (kind) => {
      const result = evaluateReports(fixtureReports("mobile"), "mobile");
      if (kind === "missing") result.measurements.pop();
      if (kind === "duplicate") result.measurements[1] = result.measurements[0];
      if (kind === "profile") result.profile = "desktop";
      if (kind === "threshold") result.measurements[0].threshold = 0.5;
      if (kind === "false-pass") result.measurements[0].value = 0.82;
      if (kind === "raw-text") result.measurements[0].route = "private-report-content";
      expect(() => renderQualitySummary(result, "mobile")).toThrow();
    },
  );

  it("writes a failure summary in CI and fails closed without disclosing malformed input", () => {
    const directory = mkdtempSync(join(tmpdir(), "clientflow-quality-summary-"));
    try {
      const input = join(directory, "policy.json");
      const output = join(directory, "summary.md");
      const reports = fixtureReports("mobile");
      reports.forEach((report) => {
        report.categories.performance.score = 0.82;
      });
      writeFileSync(input, JSON.stringify(evaluateReports(reports, "mobile")));
      const run = () =>
        spawnSync(process.execPath, [resolve("scripts/quality/summary.mjs"), "mobile", input], {
          env: { ...process.env, GITHUB_STEP_SUMMARY: output },
          encoding: "utf8",
          timeout: 30000,
          windowsHide: true,
        });
      expect(run().status).toBe(1);
      expect(readFileSync(output, "utf8")).toContain("**FAILED**");
      writeFileSync(input, "malformed-private-input");
      const invalid = run();
      expect(invalid.status).toBe(2);
      expect(readFileSync(output, "utf8")).toContain("**UNAVAILABLE**");
      expect(readFileSync(output, "utf8") + invalid.stdout + invalid.stderr).not.toContain(
        "malformed-private-input",
      );
    } finally {
      if (
        dirname(directory) !== resolve(tmpdir()) ||
        !basename(directory).startsWith("clientflow-quality-summary-")
      )
        throw new Error("Refusing unowned test cleanup.");
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("retains the independent blocking report gate and publishes the summary on failure", () => {
    const { load } = createRequire(import.meta.url)("js-yaml");
    const job = load(readFileSync(".github/workflows/lighthouse.yml", "utf8")).jobs.lighthouse;
    const summary = job.steps.find((step: { run?: string }) =>
      step.run?.includes("scripts/quality/summary.mjs"),
    );
    expect(summary.if).toBe("always()");
    expect(summary["continue-on-error"]).toBeUndefined();
    expect(
      job.steps.find((step: { run?: string }) => step.run?.includes("scripts/quality/check.mjs")),
    ).toBeDefined();
    expect(job["continue-on-error"]).toBeUndefined();
  });
});
