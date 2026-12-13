import { spawnSync } from "node:child_process";
import {
  readFileSync,
  readdirSync,
  lstatSync,
  existsSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_BLOB = 8 * 1024 * 1024;

export function sensitiveBrowserPath(path) {
  return (
    /(?:^|\/)\.auth-state[^/]*\.json$/i.test(path) ||
    /^(?:tests\/e2e\/\.auth|playwright\/\.auth|test-results|playwright-report)(?:\/|$)/i.test(path)
  );
}
/** Detect actual serialized browser-state/header structures, not token-like
 * source-code words. Never return names, cookie values or snippets. */
export function containsBrowserState(content) {
  const text = Buffer.isBuffer(content) ? content.toString("utf8") : content;
  function inspect(value, depth = 0) {
    if (!value || typeof value !== "object" || depth > 5) return false;
    if (
      Array.isArray(value.cookies) &&
      Array.isArray(value.origins) &&
      (value.cookies.length || value.origins.length)
    )
      return true;
    if (
      typeof value.name === "string" &&
      /^(cookie|set-cookie|authorization|(?:__Secure-|__Host-)?better-auth\..*(?:token|secret|session))$/i.test(
        value.name,
      ) &&
      typeof value.value === "string" &&
      value.value.length
    )
      return true;
    return Object.values(value)
      .slice(0, 10000)
      .some((child) => inspect(child, depth + 1));
  }
  try {
    return inspect(JSON.parse(text));
  } catch {
    /* Trace files may contain JSON lines. */
  }
  return text.split(/\r?\n/).some((line) => {
    if (!line.startsWith("{")) return false;
    try {
      return inspect(JSON.parse(line));
    } catch {
      return false;
    }
  });
}

function git(args, input, maxBuffer = 16 * 1024 * 1024) {
  const result = spawnSync("git", args, { cwd: root, input, maxBuffer, windowsHide: true });
  if (result.status !== 0) throw new Error("Browser-state audit Git operation failed.");
  return result.stdout;
}
export function auditBrowserState() {
  const tracked = git(["ls-files", "-z"]).toString("utf8").split("\0").filter(Boolean);
  const report = {
    ignoreRuleActive:
      spawnSync("git", ["check-ignore", "--quiet", "--", "tests/e2e/.auth-state.json"], {
        cwd: root,
        windowsHide: true,
      }).status === 0,
    shallowHistory:
      git(["rev-parse", "--is-shallow-repository"]).toString("utf8").trim() === "true",
    trackedSensitivePaths: tracked.filter(sensitiveBrowserPath).length,
    historicalSensitivePaths: 0,
    reachableObjects: 0,
    scannedHistoryBlobs: 0,
    oversizedHistoryBlobs: 0,
    historyBrowserStateBlobs: 0,
    trackedWorkingBrowserStateFiles: 0,
    localFiles: 0,
    localStructuredFilesScanned: 0,
    localBrowserStateFiles: 0,
    ignoredLocalBrowserStateFiles: 0,
    unignoredLocalBrowserStateFiles: 0,
    localOpaqueFiles: 0,
    oversizedLocalFiles: 0,
    archivesRequiringReview: 0,
  };
  for (const path of tracked) {
    if (!/\.json$/i.test(path) || !existsSync(join(root, path))) continue;
    const stat = lstatSync(join(root, path));
    if (
      stat.isFile() &&
      stat.size <= MAX_BLOB &&
      containsBrowserState(readFileSync(join(root, path)))
    )
      report.trackedWorkingBrowserStateFiles++;
  }
  const historicalPaths = git([
    "log",
    "--all",
    "--format=",
    "--name-only",
    "-z",
    "--no-renames",
    "--",
    ":(glob)**/.auth-state*.json",
    "tests/e2e/.auth",
    "playwright/.auth",
    "test-results",
    "playwright-report",
  ])
    .toString("utf8")
    .split("\0")
    .map((s) => s.trim())
    .filter(Boolean);
  report.historicalSensitivePaths = new Set(historicalPaths).size;
  const objects = [
    ...new Set(
      git(["rev-list", "--objects", "--all", "--no-object-names"])
        .toString("utf8")
        .trim()
        .split(/\r?\n/)
        .filter(Boolean),
    ),
  ];
  report.reachableObjects = objects.length;
  const metadata = objects.length
    ? git(
        ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"],
        `${objects.join("\n")}\n`,
      )
        .toString("utf8")
        .trim()
        .split(/\r?\n/)
    : [];
  const blobs = metadata.map((line) => line.split(" ")).filter(([, type]) => type === "blob");
  report.oversizedHistoryBlobs = blobs.filter(([, , size]) => Number(size) > MAX_BLOB).length;
  const eligible = blobs.filter(([, , size]) => Number(size) <= MAX_BLOB);
  // Read bounded batches: never print Git blob content, identifiers or paths.
  for (let index = 0; index < eligible.length; ) {
    const batch = [];
    let size = 0;
    while (index < eligible.length && (size < 8 * 1024 * 1024 || !batch.length)) {
      const item = eligible[index++];
      batch.push(item[0]);
      size += Number(item[2]) + 128;
    }
    const data = git(["cat-file", "--batch"], `${batch.join("\n")}\n`, size + 1024);
    let offset = 0;
    for (const _id of batch) {
      void _id;
      const end = data.indexOf(10, offset);
      if (end < 0) throw new Error("Invalid Git audit framing.");
      const length = Number(data.subarray(offset, end).toString("ascii").split(" ")[2]);
      offset = end + 1;
      if (!Number.isSafeInteger(length) || length < 0 || offset + length > data.length)
        throw new Error("Invalid Git audit size.");
      if (containsBrowserState(data.subarray(offset, offset + length)))
        report.historyBrowserStateBlobs++;
      report.scannedHistoryBlobs++;
      offset += length + 1;
    }
  }
  function walk(path) {
    if (!existsSync(path)) return;
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      report.localOpaqueFiles++;
      return;
    }
    if (stat.isDirectory()) {
      for (const item of readdirSync(path)) walk(join(path, item));
      return;
    }
    report.localFiles++;
    if (/\.zip$/i.test(path)) {
      report.archivesRequiringReview++;
      return;
    }
    if (!/\.(?:json|jsonl|trace|network|txt|log)$/i.test(path)) {
      report.localOpaqueFiles++;
      return;
    }
    if (stat.size > MAX_BLOB) {
      report.oversizedLocalFiles++;
      return;
    }
    report.localStructuredFilesScanned++;
    if (containsBrowserState(readFileSync(path))) {
      report.localBrowserStateFiles++;
      const ignored = spawnSync("git", ["check-ignore", "--quiet", "--", path], {
        cwd: root,
        windowsHide: true,
      });
      if (ignored.status === 0) report.ignoredLocalBrowserStateFiles++;
      else report.unignoredLocalBrowserStateFiles++;
    }
  }
  for (const directory of [
    "tests/e2e",
    "playwright/.auth",
    ".claudetests/e2e",
    "test-results",
    "playwright-report",
  ])
    walk(join(root, directory));
  return report;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const counts = auditBrowserState();
    mkdirSync(join(root, "test-results"), { recursive: true });
    writeFileSync(
      join(root, "test-results/browser-auth-state-audit.json"),
      JSON.stringify(
        {
          checkedAt: new Date().toISOString(),
          scope:
            "reachable local Git refs and bounded local structured browser artifacts; opaque/archive contents excluded",
          counts,
        },
        null,
        2,
      ),
    );
    console.log(JSON.stringify(counts));
    if (
      !counts.ignoreRuleActive ||
      counts.shallowHistory ||
      counts.trackedSensitivePaths ||
      counts.trackedWorkingBrowserStateFiles ||
      counts.historicalSensitivePaths ||
      counts.historyBrowserStateBlobs ||
      counts.unignoredLocalBrowserStateFiles ||
      counts.oversizedHistoryBlobs
    )
      process.exitCode = 1;
  } catch {
    console.error("Browser-state audit could not complete. No file contents were printed.");
    process.exitCode = 1;
  }
}
