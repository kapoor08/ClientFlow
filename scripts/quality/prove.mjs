import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { fixtureReports } from "./fixtures.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const parent = resolve(root, "test-results");
mkdirSync(parent, { recursive: true });
const directory = mkdtempSync(resolve(parent, "cf092-proof-"));
const output = resolve(directory, "policy.json");
function run(profile, reports) {
  for (let i = 0; i < reports.length; i++)
    writeFileSync(resolve(directory, `lhr-${i}.json`), JSON.stringify(reports[i]));
  const child = spawnSync(
    process.execPath,
    [resolve(root, "scripts/quality/check.mjs"), profile, directory, "--output", output],
    { encoding: "utf8", timeout: 30000, windowsHide: true },
  );
  assert.equal(child.error, undefined);
  return child.status;
}
try {
  for (const profile of ["mobile", "desktop"]) {
    const reports = fixtureReports(profile);
    assert.equal(run(profile, reports), 0, "Valid repeated measurements must pass.");
    for (const report of reports) report.audits["largest-contentful-paint"].numericValue = 10000;
    assert.equal(
      run(profile, reports),
      1,
      "Deliberate LCP breach must fail the actual CI report gate.",
    );
    const result = JSON.parse(readFileSync(output, "utf8"));
    assert.equal(result.passed, false);
    assert.ok(result.breaches.some((row) => row.audit === "largest-contentful-paint"));
    reports[0].runtimeError = { code: "SYNTHETIC_PAGE_LOAD_FAILURE" };
    assert.equal(run(profile, reports), 2, "Page-load failure must fail closed.");
  }
  console.log(
    "Quality policy proof passed for mobile and desktop: clean=0, deliberate LCP breach=1, unavailable=2.",
  );
} finally {
  const owned = relative(parent, directory);
  if (!owned.startsWith("cf092-proof-") || owned.includes(sep))
    throw new Error("Refusing unowned cleanup.");
  rmSync(directory, { recursive: true, force: true });
}
