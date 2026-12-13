import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
function check(source) {
  const child = spawnSync(
    process.execPath,
    [
      resolve(root, "node_modules/eslint/bin/eslint.js"),
      "--stdin",
      "--stdin-filename",
      "components/cf091-hook-probe.tsx",
      "--format",
      "json",
      "--max-warnings",
      "0",
    ],
    { cwd: root, input: source, encoding: "utf8", timeout: 60000, windowsHide: true },
  );
  if (child.error || child.signal) throw new Error("Lint probe did not finish normally.");
  const results = JSON.parse(child.stdout);
  assert.equal(results.length, 1);
  assert.equal(
    results[0].fatalErrorCount,
    0,
    "Parse/config failures do not prove hook enforcement.",
  );
  return { code: child.status, messages: results[0].messages };
}
try {
  const clean = check(
    'import { useState } from "react"; export function HookProbe() { const [value] = useState(0); return <p>{value}</p>; }',
  );
  assert.equal(clean.code, 0);
  assert.equal(clean.messages.length, 0);
  const invalid = check(
    'import { useState } from "react"; export function HookProbe({ enabled }: { enabled: boolean }) { if (enabled) { const [value] = useState(0); return <p>{value}</p>; } return null; }',
  );
  assert.equal(invalid.code, 1);
  assert.equal(invalid.messages.length, 1);
  assert.equal(invalid.messages[0].ruleId, "react-hooks/rules-of-hooks");
  assert.equal(invalid.messages[0].severity, 2);
  console.log(
    "Lint negative proof passed: valid hooks exit 0; conditional hook exits 1 with a rules-of-hooks error.",
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
