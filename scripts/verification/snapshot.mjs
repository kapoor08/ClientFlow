import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

export function assertManifestLock(manifest, lock) {
  if (lock.lockfileVersion !== 3 || !lock.packages?.[""])
    throw new Error("A complete npm v3 lockfile is required.");
  for (const group of ["dependencies", "devDependencies", "optionalDependencies"])
    if (
      JSON.stringify(Object.entries(manifest[group] || {}).sort()) !==
      JSON.stringify(Object.entries(lock.packages[""][group] || {}).sort())
    )
      throw new Error(
        "Manifest/lock disagreement; reconcile intentional changes before installation.",
      );
}

export function safeSnapshotPath(path) {
  return (
    typeof path === "string" &&
    path.length > 0 &&
    !isAbsolute(path) &&
    !path.includes("\\") &&
    !path.includes(":") &&
    !path.split("/").some((part) => !part || part === ".." || part === ".") &&
    !/^(?:node_modules|\.git|\.next|test-results|coverage|playwright-report)(\/|$)/i.test(path) &&
    !/(^|\/)(?:\.auth|\.aws|\.ssh|\.codex|\.agents|\.git)(\/|$)/i.test(path) &&
    !/(^|\/)\.npmrc$/i.test(path) &&
    !/(^|\/)\.env(?!\.example$)(?:[./]|$)/i.test(path) &&
    !/(?:\.pem|\.p12|\.pfx|\.key|auth-state.*\.json)$/i.test(path)
  );
}
export function baselineEnvironment(env) {
  const result = {};
  for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP", "PATH", "Path", "PATHEXT", "COMSPEC"])
    if (env[key]) result[key] = env[key];
  return {
    ...result,
    CI: "true",
    NEXT_TELEMETRY_DISABLED: "1",
    BETTER_AUTH_TELEMETRY: "0",
    DO_NOT_TRACK: "1",
    DRIZZLE_LOG_QUERIES: "0",
  };
}
export function sourceFiles(root) {
  const files = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  )
    .split("\0")
    .filter(Boolean);
  return [...new Set(files)].filter((path) => existsSync(join(root, path))).sort();
}
export function sourceDigest(root, files) {
  const digest = createHash("sha256");
  for (const path of files) {
    if (!safeSnapshotPath(path) || !lstatSync(join(root, path)).isFile())
      throw new Error(
        "Snapshot contains an unsafe/generated/private path; no install was attempted.",
      );
    digest
      .update(path)
      .update("\0")
      .update(readFileSync(join(root, path)))
      .update("\0");
  }
  return digest.digest("hex");
}
export function createVerificationSnapshot(root) {
  const manifest = readFileSync(join(root, "package.json")),
    lock = readFileSync(join(root, "package-lock.json"));
  assertManifestLock(JSON.parse(manifest), JSON.parse(lock));
  const files = sourceFiles(root),
    before = sourceDigest(root, files);
  const directory = mkdtempSync(join(tmpdir(), "clientflow-cf098-"));
  for (const path of files) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    copyFileSync(join(root, path), join(directory, path));
  }
  if (before !== sourceDigest(root, sourceFiles(root)) || before !== sourceDigest(directory, files))
    throw new Error(
      "Source changed while taking the snapshot; discard it and retry after reconciliation.",
    );
  const report = {
    version: 1,
    capturedAt: new Date().toISOString(),
    directory,
    files: files.length,
    sourceSha256: before,
    manifestSha256: createHash("sha256").update(manifest).digest("hex"),
    lockSha256: createHash("sha256").update(lock).digest("hex"),
    node: process.versions.node,
    containsRealEnvironment: false,
    cleanInstallVerified: false,
    checksVerified: false,
  };
  writeFileSync(
    join(directory, ".cf098-owned-snapshot.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  const output = join(root, "test-results/verification");
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, "snapshot.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
if (process.argv[1] && relative(resolve(process.argv[1]), fileURLToPath(import.meta.url)) === "") {
  try {
    if (process.argv.length !== 2)
      throw new Error("Snapshot accepts no destination or credential overrides.");
    console.log(JSON.stringify(createVerificationSnapshot(root), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Verification snapshot failed.");
    process.exitCode = 1;
  }
}
