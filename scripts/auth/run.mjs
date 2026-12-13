import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertToolchain,
  assertExpectedSchema,
  normalizeSchema,
  offlineEnvironment,
} from "./policy.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
let scratch;
try {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || !["generate", "check", "secret"].includes(mode))
    throw new Error("Use auth:generate, auth:check or auth:secret without additional arguments.");
  const output = join(root, "test-results/auth");
  mkdirSync(output, { recursive: true });
  if (mode !== "secret") {
    // Invalidate prior success before version admission or any CLI execution.
    rmSync(join(output, "schema.ts"), { force: true });
    rmSync(join(output, "check-report.json"), { force: true });
  }
  const installed = Object.fromEntries(
    ["better-auth", "@better-auth/core", "auth"].map((name) => [
      name,
      readJson(join(root, "node_modules", name, "package.json")).version,
    ]),
  );
  const version = assertToolchain(
    readJson(join(root, "package.json")),
    readJson(join(root, "package-lock.json")),
    installed,
  );
  scratch = mkdtempSync(join(output, "isolated-"));
  const cli = join(root, "node_modules/auth/dist/index.mjs");
  const invoke = (args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: scratch,
      env: offlineEnvironment(process.env),
      encoding: "utf8",
      timeout: 60000,
      maxBuffer: 512 * 1024,
      windowsHide: true,
    });
    if (result.error?.code === "ETIMEDOUT")
      throw new Error("Pinned auth CLI exceeded its 60-second deadline; no schema was approved.");
    if (result.error || result.status !== 0)
      throw new Error("Pinned auth CLI failed; no schema was approved.");
    return result.stdout;
  };
  if (mode === "secret") {
    // Explicitly requested secret output goes only to stdout, never a report/file.
    const match = invoke(["secret"]).match(/^BETTER_AUTH_SECRET=([a-f0-9]{64})$/m);
    if (!match) throw new Error("Pinned auth CLI returned an unexpected secret format.");
    process.stdout.write(`BETTER_AUTH_SECRET=${match[1]}\n`);
  } else {
    const generate = (name) => {
      const target = join(scratch, name);
      invoke([
        "generate",
        "--config",
        join(root, "scripts/auth/config.ts"),
        "--adapter",
        "drizzle",
        "--dialect",
        "postgresql",
        "--output",
        target,
        "--yes",
      ]);
      return readFileSync(target, "utf8");
    };
    const first = generate("first.ts");
    let report;
    if (mode === "check") {
      const expected = readFileSync(join(root, "scripts/auth/expected-schema.txt"), "utf8");
      assertExpectedSchema(first, generate("second.ts"), expected);
      let sourceCommit = null,
        cleanCheckout = false;
      try {
        const options = {
          cwd: root,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        };
        sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], options).trim();
        cleanCheckout =
          execFileSync(
            "git",
            ["status", "--porcelain", "--untracked-files=normal"],
            options,
          ).trim() === "";
      } catch {
        /* Manual source snapshots may have no Git metadata. */
      }
      const github = process.env.GITHUB_ACTIONS === "true";
      if (
        github &&
        (!cleanCheckout ||
          sourceCommit !== process.env.GITHUB_SHA ||
          !/^[a-f0-9]{40}$/.test(sourceCommit || "") ||
          !/^[1-9]\d*$/.test(process.env.GITHUB_RUN_ID || "") ||
          !/^[1-9]\d*$/.test(process.env.GITHUB_RUN_ATTEMPT || "") ||
          !/^[\w.-]+\/[\w.-]+$/.test(process.env.GITHUB_REPOSITORY || ""))
      )
        throw new Error(
          "Auth CI verification requires a clean checkout matching workflow metadata.",
        );
      const hash = (text) => createHash("sha256").update(normalizeSchema(text)).digest("hex");
      report = {
        version: 1,
        authVersion: version,
        nodeVersion: process.versions.node,
        generations: 2,
        baselineMatched: true,
        schemaSha256: hash(first),
        baselineSha256: hash(expected),
        checkedAt: new Date().toISOString(),
        sourceCommit,
        cleanCheckout,
        context: github ? "github-actions" : "manual",
        ...(github
          ? {
              repository: process.env.GITHUB_REPOSITORY,
              runId: process.env.GITHUB_RUN_ID,
              runAttempt: process.env.GITHUB_RUN_ATTEMPT,
            }
          : {}),
      };
    }
    // Publish review artifacts only after every required check has passed.
    writeFileSync(join(output, "schema.ts"), normalizeSchema(first));
    if (report)
      writeFileSync(join(output, "check-report.json"), JSON.stringify(report, null, 2) + "\n");
    console.log(
      `Auth ${version}: ${mode === "check" ? "two generations match the reviewed baseline" : "candidate written to test-results/auth/schema.ts; review before merging"}.`,
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Auth tooling unavailable.");
  process.exitCode = 1;
} finally {
  // Only this invocation's freshly created scratch directory is removed.
  if (scratch && dirname(resolve(scratch)) === join(root, "test-results/auth"))
    rmSync(scratch, { recursive: true, force: true });
}
