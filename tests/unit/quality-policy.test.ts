// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import policy from "../../scripts/quality/policy.cjs";
import { fixtureReports } from "../../scripts/quality/fixtures.mjs";
import { evaluateReports } from "../../scripts/quality/reports.mjs";
import { runCriticalTests } from "../../scripts/critical-tests/run.mjs";
import { seedPublicPlans } from "../../scripts/quality/seed.mjs";
const { load } = createRequire(import.meta.url)("js-yaml");
const db = vi.hoisted(() => ({ connect: vi.fn(), query: vi.fn(), end: vi.fn() }));
vi.mock("@neondatabase/serverless", async (original) => {
  const actual = await original<typeof import("@neondatabase/serverless")>();
  return {
    ...actual,
    Client: class {
      connect = db.connect;
      query = db.query;
      end = db.end;
    },
  };
});
const now = new Date("2026-12-08T12:00:00Z");
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("CF-092 repeated public quality measurements", () => {
  it.each(["mobile", "desktop"])(
    "passes complete %s reports and preserves the existing minimum budgets",
    (profile) => {
      const config = policy.configuration(profile);
      expect(config.ci.collect.numberOfRuns).toBe(3);
      expect(config.ci.collect.settings.formFactor).toBe(profile);
      expect(config.ci.assert.assertions["categories:performance"]).toEqual([
        "error",
        { minScore: 0.85, aggregationMethod: "median" },
      ]);
      expect(evaluateReports(fixtureReports(profile, now), profile, now)).toMatchObject({
        passed: true,
        runs: 15,
        routes: 5,
      });
      expect(config.ci).not.toHaveProperty("upload");
    },
  );
  it("uses medians per metric and route instead of choosing a best run or pooling routes", () => {
    const reports = fixtureReports("mobile", now);
    reports[0].audits["largest-contentful-paint"].numericValue = 10000;
    expect(evaluateReports(reports, "mobile", now).passed).toBe(true);
    reports[1].audits["largest-contentful-paint"].numericValue = 10000;
    expect(evaluateReports(reports, "mobile", now).breaches).toEqual([
      expect.objectContaining({ route: "/", audit: "largest-contentful-paint", value: 10000 }),
    ]);
  });
  it("checks individual accessibility requirements in every repetition including contrast", () => {
    const reports = fixtureReports("desktop", now);
    reports[0].audits["color-contrast"] = { score: 0, scoreDisplayMode: "binary" };
    expect(evaluateReports(reports, "desktop", now).breaches).toContainEqual(
      expect.objectContaining({ audit: "color-contrast", aggregation: "pessimistic" }),
    );
    Object.assign(reports[0].audits["color-contrast"], {
      score: null,
      scoreDisplayMode: "notApplicable",
    });
    expect(evaluateReports(reports, "desktop", now).passed).toBe(true);
  });
  it.each([
    "missing",
    "duplicate",
    "profile",
    "emulation",
    "throttling",
    "redirect",
    "failure",
    "stale",
    "future",
    "missing-metric",
    "missing-category",
    "invalid-category",
    "unexpected-route",
    "old-engine",
  ])("fails closed for %s evidence", (kind) => {
    const reports = fixtureReports("mobile", now);
    if (kind === "missing") reports.pop();
    if (kind === "old-engine") reports[0].lighthouseVersion = "12.6.1";
    if (kind === "duplicate") reports[1] = structuredClone(reports[0]);
    if (kind === "profile") reports[0].configSettings.formFactor = "desktop";
    if (kind === "emulation") reports[0].configSettings.screenEmulation.mobile = false;
    if (kind === "throttling") reports[0].configSettings.throttlingMethod = "provided";
    if (kind === "redirect") reports[0].finalDisplayedUrl = policy.origin + "/auth/sign-in";
    if (kind === "failure") Object.assign(reports[0], { runtimeError: { code: "PAGE_ERROR" } });
    if (kind === "stale") reports[0].fetchTime = "2026-12-07T11:59:59Z";
    if (kind === "future") reports[0].fetchTime = "2026-12-08T12:06:00Z";
    if (kind === "missing-metric") delete reports[0].audits["largest-contentful-paint"];
    if (kind === "missing-category") delete reports[0].categories.accessibility;
    if (kind === "invalid-category") reports[0].categories.accessibility.score = Number.NaN;
    if (kind === "unexpected-route") reports[0].requestedUrl = "https://external.invalid/";
    expect(() => evaluateReports(reports, "mobile", now)).toThrow();
  });
  it("rejects unsupported profiles", () => expect(() => policy.configuration("tablet")).toThrow());
  it("connects blocking profiles, private artifacts, isolated PostgreSQL and the proof to PR CI", () => {
    const workflow = load(readFileSync(".github/workflows/lighthouse.yml", "utf8"));
    expect(workflow.on).toHaveProperty("workflow_call");
    expect(workflow.on.schedule).toHaveLength(1);
    const job = workflow.jobs.lighthouse;
    expect(job.strategy.matrix.profile).toEqual(["mobile", "desktop"]);
    expect(job.strategy["fail-fast"]).toBe(false);
    expect(job["continue-on-error"]).toBeUndefined();
    expect(job.services.postgres.image).toBe("postgres:17");
    expect(job.steps).toContainEqual(expect.objectContaining({ run: "npm run quality:prove" }));
    const collect = job.steps.find((step: { id?: string }) => step.id === "collect");
    expect(collect.run.trim().split("\n")).toEqual([
      "npm exec --yes --package=@lhci/cli@0.16.1 -- lhci collect --config=./.lighthouserc.cjs",
      "npm exec --yes --package=@lhci/cli@0.16.1 -- lhci assert --config=./.lighthouserc.cjs",
    ]);
    expect(collect.run).not.toContain("upload");
    const evidence = job.steps.find((step: { uses?: string }) =>
      step.uses?.startsWith("actions/upload-artifact@"),
    );
    expect(evidence.with["include-hidden-files"]).toBe(true);
    expect(evidence.with.path.trim().split("\n")).toEqual([
      ".lighthouseci/lhr-*.json",
      ".lighthouseci/lhr-*.html",
      ".lighthouseci/assertion-results.json",
      "test-results/quality/${{ matrix.profile }}-policy.json",
    ]);
    expect(JSON.stringify(job)).not.toContain("secrets.");
    expect(JSON.stringify(job)).not.toContain("|| true");
    const main = load(readFileSync(".github/workflows/ci.yml", "utf8"));
    expect(main.jobs["public-quality"].uses).toBe("./.github/workflows/lighthouse.yml");
  });
  it("requires explicit production quality admission before any database access", async () => {
    vi.stubEnv("CLIENTFLOW_QUALITY_TESTS", "");
    await expect(runCriticalTests({ suite: "quality", operation: async () => {} })).rejects.toThrow(
      "Opt in",
    );
    vi.stubEnv("CLIENTFLOW_QUALITY_TESTS", "1");
    await expect(runCriticalTests({ suite: "quality" })).rejects.toThrow("owned server operation");
    await expect(
      runCriticalTests({
        suite: "quality",
        args: ["--base-url=external"],
        operation: async () => {},
      }),
    ).rejects.toThrow("no browser overrides");
    expect(db.connect).not.toHaveBeenCalled();
  });
  it("seeds only owned local synthetic pricing and closes connections on query failure", async () => {
    await expect(seedPublicPlans("postgresql://remote.invalid/app")).rejects.toThrow(
      "owned disposable",
    );
    expect(db.connect).not.toHaveBeenCalled();
    const url = `postgresql://cf083:cf083-test-only@127.0.0.1:5432/cf083_${"a".repeat(32)}`;
    await seedPublicPlans(url);
    expect(db.query).toHaveBeenCalledTimes(2);
    expect(db.end).toHaveBeenCalledTimes(1);
    db.query.mockRejectedValueOnce(new Error("synthetic query failure"));
    await expect(seedPublicPlans(url)).rejects.toThrow("synthetic query failure");
    expect(db.end).toHaveBeenCalledTimes(2);
  });
});
