import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { lockfileDigest } from "./audit-policy.mjs";
import { validateActionReference } from "./check-actions.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const parent = resolve(root, "test-results");
mkdirSync(parent, { recursive: true });
const directory = mkdtempSync(resolve(parent, "cf090-probe-"));
const fixture = resolve(directory, "audit.json");
const output = resolve(directory, "report.json");
const triage = resolve(directory, "triage.json");
const exceptions = resolve(directory, "exceptions.json");
const lockfileSha256 = lockfileDigest(
  JSON.parse(readFileSync(resolve(root, "package-lock.json"), "utf8")),
);
const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
function run(report, npmExitCode) {
  writeFileSync(
    fixture,
    JSON.stringify({ capturedAt: new Date().toISOString(), npmExitCode, lockfileSha256, report }),
  );
  return spawnSync(
    process.execPath,
    [
      resolve(root, "scripts/security/check-audit.mjs"),
      fixture,
      "--output",
      output,
      "--triage",
      triage,
      "--exceptions",
      exceptions,
    ],
    { cwd: root, encoding: "utf8", timeout: 30000, windowsHide: true },
  );
}
try {
  // Isolate proof policy from real future exceptions and historical triage deadlines.
  writeFileSync(
    triage,
    JSON.stringify({
      version: 1,
      entries: [
        {
          package: "tar",
          owner: "synthetic-proof",
          tracking: "synthetic-fixture",
          firstSeen: new Date().toISOString().slice(0, 10),
        },
      ],
    }),
  );
  writeFileSync(exceptions, JSON.stringify({ version: 1, exceptions: [] }));
  const clean = {
    auditReportVersion: 2,
    vulnerabilities: {},
    metadata: { vulnerabilities: counts, dependencies: { total: 1 } },
  };
  assert.equal(run(clean, 0).status, 0, "Clean fixture must pass the actual policy command.");
  assert.equal(JSON.parse(readFileSync(output, "utf8")).blocked, 0);
  const high = structuredClone(clean);
  high.vulnerabilities.tar = {
    name: "tar",
    severity: "high",
    range: "<8.0.2",
    nodes: ["node_modules/tar"],
    via: [
      {
        url: "https://github.com/advisories/GHSA-7c32-79xj-j3jp",
        severity: "high",
        range: "<8.0.2",
      },
    ],
  };
  high.metadata.vulnerabilities = { ...counts, high: 1, total: 1 };
  assert.equal(run(high, 1).status, 1, "Known high finding must fail the actual policy command.");
  const result = JSON.parse(readFileSync(output, "utf8"));
  assert.equal(result.blocked, 1);
  assert.equal(result.findings[0].status, "blocked");
  assert.ok(result.findings[0].reasons.includes("severity"));
  assert.equal(
    run({ error: { code: "REGISTRY_UNAVAILABLE" } }, 1).status,
    2,
    "Registry errors must not masquerade as clean audits.",
  );
  assert.throws(() => validateActionReference("actions/checkout@v4"));
  console.log(
    "Security policy proof passed: clean=0, known high=1, unavailable=2; mutable action rejected.",
  );
} finally {
  const owned = relative(parent, directory);
  if (!owned.startsWith("cf090-probe-") || owned.includes(sep))
    throw new Error("Refusing cleanup outside the owned proof directory.");
  rmSync(directory, { recursive: true, force: true });
}
