import { spawn } from "node:child_process";
import { readFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { lockfileDigest, normalizeAudit } from "./audit-policy.mjs";
import { checkAudit } from "./check-audit.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const directory = resolve(root, "test-results/dependency-security");
export async function runAudit() {
  mkdirSync(directory, { recursive: true });
  // An unavailable current audit must never leave a prior successful result.
  for (const name of ["audit.json", "policy-report.json", "status.json"])
    rmSync(resolve(directory, name), { force: true });
  const command = [
    "audit",
    "--json",
    "--package-lock-only",
    "--include=dev",
    "--include=optional",
    "--include=peer",
    "--audit-level=info",
    "--audit=true",
    "--registry=https://registry.npmjs.org",
    "--fetch-retries=1",
    "--fetch-timeout=30000",
  ];
  let child;
  try {
    const before = lockfileDigest(
      JSON.parse(readFileSync(resolve(root, "package-lock.json"), "utf8")),
    );
    const windows = process.platform === "win32";
    child = spawn(
      windows ? "cmd.exe" : "npm",
      windows ? ["/d", "/s", "/c", "npm.cmd " + command.join(" ")] : command,
      { cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    child.stdout.on("data", (value) => {
      output += value;
      if (output.length > 16 * 1024 * 1024) child.kill();
    });
    // Do not echo registry/proxy errors or ambient authentication configuration.
    child.stderr.resume();
    const timer = setTimeout(() => child.kill(), 90000);
    let code;
    try {
      code = await new Promise((ok, fail) => {
        child.once("error", fail);
        child.once("close", ok);
      });
    } finally {
      clearTimeout(timer);
    }
    if (
      before !==
      lockfileDigest(JSON.parse(readFileSync(resolve(root, "package-lock.json"), "utf8")))
    )
      throw new Error("Lockfile changed during audit.");
    const envelope = {
      capturedAt: new Date().toISOString(),
      npmExitCode: code,
      lockfileSha256: before,
      report: JSON.parse(output),
    };
    const path = resolve(directory, "audit.json");
    // Invalid endpoint responses can contain arbitrary error text. Do not publish them.
    normalizeAudit(envelope.report, code);
    writeFileSync(path, JSON.stringify(envelope, null, 2) + "\n");
    const result = checkAudit(path);
    writeFileSync(
      resolve(directory, "status.json"),
      JSON.stringify({
        status: result.blocked ? "blocked" : "passed",
        capturedAt: envelope.capturedAt,
      }) + "\n",
    );
    return result.blocked ? 1 : 0;
  } catch {
    writeFileSync(
      resolve(directory, "status.json"),
      JSON.stringify({ status: "unavailable", evaluatedAt: new Date().toISOString() }) + "\n",
    );
    console.error(
      "Dependency audit unavailable or invalid. Security gate failed; no clean result was established.",
    );
    return 2;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await runAudit();
