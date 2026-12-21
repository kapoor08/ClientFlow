// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import {
  evaluateAudit,
  lockfileDigest,
  normalizeAudit,
} from "../../scripts/security/audit-policy.mjs";
import {
  checkActions,
  validateActionReference,
  validateWorkflow,
} from "../../scripts/security/check-actions.mjs";

const { load } = createRequire(import.meta.url)("js-yaml");
const now = new Date("2026-12-08T12:00:00Z");
const lock = { lockfileVersion: 3 };
const emptyPolicy = { version: 1, exceptions: [] };

describe("browser runner compatibility", () => {
  it("keeps browser jobs on the supported Ubuntu release instead of a moving alias", () => {
    const ci = load(readFileSync(".github/workflows/ci.yml", "utf8"));
    const quality = load(readFileSync(".github/workflows/lighthouse.yml", "utf8"));
    for (const job of [
      ci.jobs["critical-browser"],
      ci.jobs["production-csp-browser"],
      quality.jobs.lighthouse,
    ]) {
      expect(job["runs-on"]).toBe("ubuntu-24.04");
    }
    for (const name of ["critical-browser", "production-csp-browser"]) {
      expect(ci.jobs[name].steps).toContainEqual({
        run: "npx playwright install --with-deps chromium",
        "timeout-minutes": 5,
      });
    }
  });
});
const registry = {
  version: 1,
  entries: [{ package: "tar", owner: "maintainer", tracking: "issue/1", firstSeen: "2026-12-08" }],
};
const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
function node(
  name = "tar",
  severity = "high",
  via: (string | { url: string; severity: string; range: string })[] = [
    { url: "https://github.com/advisories/GHSA-7c32-79xj-j3jp", severity, range: "<8.0.2" },
  ],
) {
  return { name, severity, range: "<8.0.2", nodes: [`node_modules/${name}`], via };
}
function envelope(records: Record<string, ReturnType<typeof node>> = { tar: node() }) {
  return {
    capturedAt: now.toISOString(),
    lockfileSha256: lockfileDigest(lock),
    npmExitCode: Object.keys(records).length ? 1 : 0,
    report: {
      auditReportVersion: 2,
      vulnerabilities: records,
      metadata: {
        dependencies: { total: 100 },
        vulnerabilities: {
          ...counts,
          ...Object.fromEntries(
            Object.keys(counts)
              .filter((s) => s !== "total")
              .map((s) => [s, Object.values(records).filter((r) => r.severity === s).length]),
          ),
          total: Object.keys(records).length,
        },
      },
    },
  };
}
function evaluate(
  data = envelope(),
  triage = registry,
  policy: { version: number; exceptions: object[] } = emptyPolicy,
  clock = now,
) {
  return evaluateAudit(data, lock, triage, policy, clock);
}
function exception(data = envelope()) {
  return {
    package: "tar",
    owner: "reviewer",
    reason: "Temporary remediation work",
    mitigation: "Isolated build input",
    review: "review/123",
    approvedAt: "2026-12-08",
    expiresAt: "2026-12-10",
    fingerprint: normalizeAudit(data.report, data.npmExitCode)[0].fingerprint,
    lockfileSha256: lockfileDigest(lock),
  };
}

describe("CF-090 dependency policy", () => {
  it("passes a complete clean audit and blocks high severity immediately despite a future deadline", () => {
    expect(evaluate(envelope({})).blocked).toBe(0);
    expect(evaluate().findings[0]).toMatchObject({
      status: "blocked",
      reasons: ["severity"],
      dueAt: "2026-12-15T00:00:00.000Z",
    });
  });
  it.each(["info", "low", "moderate"])(
    "requires triage for %s and enforces its deadline",
    (severity) => {
      const data = envelope({ tar: node("tar", severity) });
      expect(evaluate(data, { version: 1, entries: [] }).blocked).toBe(1);
      expect(evaluate(data).findings[0].status).toBe("tracked");
      const days = severity === "moderate" ? 30 : 90;
      const later = new Date(now.getTime() + days * 86400000);
      data.capturedAt = later.toISOString();
      expect(evaluate(data, registry, emptyPolicy, later).findings[0].reasons).toContain(
        "remediation-overdue",
      );
    },
  );
  it("resolves inherited advisories through cycles without downgrading severity", () => {
    const data = envelope({
      tar: node("tar", "moderate", ["child"]),
      child: node("child", "high", ["tar", ...node().via]),
    });
    expect(normalizeAudit(data.report, 1)).toHaveLength(2);
    expect(normalizeAudit(data.report, 1)[1].severity).toBe("high");
    data.report.vulnerabilities.child.via = ["tar"];
    expect(() => normalizeAudit(data.report, 1)).toThrow("no resolvable advisory");
  });
  it.each(["exit", "version", "counts", "dependencies", "identity", "scope", "graph"])(
    "fails closed for malformed audit %s",
    (kind) => {
      const data = envelope();
      if (kind === "exit") data.npmExitCode = 0;
      if (kind === "version") data.report.auditReportVersion = 1;
      if (kind === "counts") data.report.metadata.vulnerabilities.total = 0;
      if (kind === "dependencies") data.report.metadata.dependencies.total = 0;
      if (kind === "identity")
        data.report.vulnerabilities.tar.via = [
          { url: "https://untrusted.test/advisory", range: "*", severity: "high" },
        ];
      if (kind === "scope") data.report.vulnerabilities.tar.nodes = [];
      if (kind === "graph") data.report.vulnerabilities.tar.via = ["missing"];
      expect(() => evaluate(data)).toThrow();
    },
  );
  it("rejects registry failure reports even when npm exits one", () => {
    expect(() => normalizeAudit({ error: { code: "ENETUNREACH" } }, 1)).toThrow();
  });
  it.each(["stale", "future", "lock"])("rejects %s audit evidence", (kind) => {
    const data = envelope();
    if (kind === "stale") data.capturedAt = "2026-12-07T11:59:59Z";
    if (kind === "future") data.capturedAt = "2026-12-08T12:06:00Z";
    if (kind === "lock") data.lockfileSha256 = "0".repeat(64);
    expect(() => evaluate(data)).toThrow();
  });
  it("permits only a current reviewed exact-scope exception for eligible triaged findings", () => {
    const data = envelope();
    const policy = { version: 1, exceptions: [exception(data)] };
    expect(evaluate(data, registry, policy).findings[0]).toMatchObject({
      status: "excepted",
      exceptionExpiresAt: "2026-12-10",
    });
    expect(evaluate(data, { version: 1, entries: [] }, policy).blocked).toBe(1);
    data.report.vulnerabilities.tar.nodes.push("node_modules/other/node_modules/tar");
    expect(() => evaluate(data, registry, policy)).toThrow("no longer matches");
  });
  it.each([
    "expired",
    "long",
    "future",
    "owner",
    "reason",
    "mitigation",
    "review",
    "fingerprint",
    "lock",
    "duplicate",
  ])("rejects %s exceptions", (kind) => {
    const entry = exception();
    if (kind === "expired") entry.expiresAt = "2026-12-08";
    if (kind === "long") entry.expiresAt = "2026-12-16";
    if (kind === "future") entry.approvedAt = "2026-12-09";
    if (["owner", "reason", "mitigation", "review"].includes(kind))
      Object.assign(entry, { [kind]: "" });
    if (kind === "fingerprint") entry.fingerprint = "0".repeat(64);
    if (kind === "lock") entry.lockfileSha256 = "0".repeat(64);
    expect(() =>
      evaluate(envelope(), registry, {
        version: 1,
        exceptions: kind === "duplicate" ? [entry, entry] : [entry],
      }),
    ).toThrow();
  });
  it("never waives critical findings and rejects stale exceptions after removal", () => {
    const data = envelope({ tar: node("tar", "critical") });
    expect(evaluate(data).blocked).toBe(1);
    expect(() => evaluate(data, registry, { version: 1, exceptions: [exception(data)] })).toThrow();
    expect(() =>
      evaluate(envelope({}), registry, { version: 1, exceptions: [exception()] }),
    ).toThrow();
  });
  it.each(["2026-02-30", "2026-12-09"])("rejects invalid/future triage dates %s", (date) => {
    expect(() =>
      evaluate(envelope(), { version: 1, entries: [{ ...registry.entries[0], firstSeen: date }] }),
    ).toThrow();
  });
});

describe("CF-090 immutable workflow references", () => {
  it("runs the shared CI on every branch and pins the resolver before every clean install", () => {
    const ci = load(readFileSync(".github/workflows/ci.yml", "utf8"));
    expect(ci.on.push.branches).toEqual(["**"]);
    expect(ci.on).toHaveProperty("pull_request");
    expect(ci.on.pull_request?.branches).toBeUndefined();
    expect(ci.on).toHaveProperty("workflow_dispatch");
    for (const file of readdirSync(".github/workflows").filter((file) => file.endsWith(".yml"))) {
      const workflow = load(readFileSync(`.github/workflows/${file}`, "utf8"));
      for (const job of Object.values(workflow.jobs) as Array<{
        steps?: Array<{ run?: string; uses?: string; with?: Record<string, unknown> }>;
      }>) {
        const steps = job.steps ?? [];
        const installs = steps.flatMap((step, index) =>
          /^npm ci(?:\s|$)/.test(step.run ?? "") ? [index] : [],
        );
        for (const install of installs) {
          const setup = steps.findIndex((step) => step.uses?.startsWith("actions/setup-node@"));
          const resolver = steps.findIndex(
            (step) => step.run === "npm install --global npm@11.13.0",
          );
          expect(setup, `${file} node setup`).toBeGreaterThanOrEqual(0);
          expect(steps[setup].with?.["node-version"], `${file} node version`).toBe("24.17.0");
          expect(resolver, `${file} npm setup`).toBeGreaterThan(setup);
          expect(install, `${file} installation order`).toBeGreaterThan(resolver);
        }
      }
    }
  });
  it.each(["success", "failure", "cancelled", "skipped", ""])(
    "makes the existing required check fail closed for security result %s",
    (result) => {
      const workflow = load(readFileSync(".github/workflows/ci.yml", "utf8"));
      const job = workflow.jobs.verify;
      expect(job.name).toBe("Typecheck · Lint · Test · Build");
      expect(job.needs).toBe("dependency-security");
      expect(job.if).toBe("${{ always() }}");
      const guard = job.steps[0];
      expect(guard.env.DEPENDENCY_SECURITY_RESULT).toBe("${{ needs.dependency-security.result }}");
      const match = guard.run.match(/^node -e "(.+)"$/);
      expect(match).not.toBeNull();
      const child = spawnSync(process.execPath, ["-e", match[1]], {
        env: { ...process.env, DEPENDENCY_SECURITY_RESULT: result },
        encoding: "utf8",
        timeout: 10000,
        windowsHide: true,
      });
      expect(child.status).toBe(result === "success" ? 0 : 1);
      expect(child.stdout).toBe("");
      expect(child.stderr).toBe("");
    },
  );
  it.each([
    "actions/checkout@v4",
    "owner/repo@main",
    "docker://alpine:latest",
    "./../outside",
    "./missing-action",
    "${{ inputs.action }}",
  ])("rejects %s", (reference) => {
    expect(() => validateActionReference(reference)).toThrow();
  });
  it("accepts exact commit SHAs, Docker digests and a checked-in reusable workflow", () => {
    expect(() => validateActionReference("./package.json")).toThrow("scanned workflow");
    for (const reference of [
      `actions/checkout@${"a".repeat(40)}`,
      `docker://alpine@sha256:${"b".repeat(64)}`,
      "./.github/workflows/dependency-security.yml",
    ])
      expect(() => validateActionReference(reference)).not.toThrow();
  });
  it.each([
    "jobs: { build: { steps: [{ 'uses': 'actions/checkout@v4' }] } }",
    "step: &action { uses: 'actions/checkout@v4' }\njobs: { build: { steps: [*action] } }",
  ])("inspects parsed YAML rather than matching lines", (source) => {
    expect(() => validateWorkflow(load(source))).toThrow("full commit SHA");
  });
  it("checks real workflow pins and keeps security blocking, scheduled and managed by Dependabot", () => {
    expect(checkActions().references).toBeGreaterThan(20);
    const workflow = load(readFileSync(".github/workflows/dependency-security.yml", "utf8"));
    expect(workflow.on.schedule).toHaveLength(1);
    expect(workflow.permissions).toEqual({ contents: "read" });
    const steps = workflow.jobs.audit.steps;
    const setup = steps.findIndex((step: { uses?: string }) =>
      step.uses?.startsWith("actions/setup-node@"),
    );
    const resolver = steps.findIndex(
      (step: { run?: string }) => step.run === "npm install --global npm@11.13.0",
    );
    const install = steps.findIndex(
      (step: { run?: string }) => step.run === "npm ci --ignore-scripts",
    );
    expect(steps[setup].with["node-version"]).toBe("24.17.0");
    expect(resolver).toBeGreaterThan(setup);
    expect(install).toBeGreaterThan(resolver);
    for (const command of [
      "npm run security:actions",
      "npm run security:prove",
      "npm run security:audit",
    ]) {
      expect(steps.find((step: { run?: string }) => step.run === command)).toBeDefined();
    }
    expect(
      steps.some(
        (step: Record<string, unknown>) =>
          step["continue-on-error"] || String(step.run).includes("|| true"),
      ),
    ).toBe(false);
    const main = load(readFileSync(".github/workflows/ci.yml", "utf8"));
    expect(main.jobs["dependency-security"].uses).toBe(
      "./.github/workflows/dependency-security.yml",
    );
    const mainSteps = main.jobs.verify.steps;
    const mainSetup = mainSteps.findIndex((step: { uses?: string }) =>
      step.uses?.startsWith("actions/setup-node@"),
    );
    const mainResolver = mainSteps.findIndex(
      (step: { run?: string }) => step.run === "npm install --global npm@11.13.0",
    );
    const mainInstall = mainSteps.findIndex((step: { run?: string }) => step.run === "npm ci");
    expect(mainSteps[mainSetup].with["node-version"]).toBe("24.17.0");
    expect(mainResolver).toBeGreaterThan(mainSetup);
    expect(mainInstall).toBeGreaterThan(mainResolver);
    expect(readFileSync(".github/workflows/ci.yml", "utf8")).not.toContain(
      "npm audit --audit-level=high || true",
    );
    const updates = load(readFileSync(".github/dependabot.yml", "utf8")).updates;
    expect(
      updates.some(
        (entry: Record<string, unknown>) => entry["package-ecosystem"] === "github-actions",
      ),
    ).toBe(true);
    expect(JSON.parse(readFileSync("security/dependency-exceptions.json", "utf8")).version).toBe(1);
  });
});
