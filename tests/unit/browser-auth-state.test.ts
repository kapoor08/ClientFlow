// @vitest-environment node
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  unlinkSync,
  rmSync,
} from "node:fs";
import { join, resolve, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  containsBrowserState,
  sensitiveBrowserPath,
} from "../../scripts/audit-browser-auth-state.mjs";
const secret = "synthetic-private-session-cookie-sentinel";
const state = JSON.stringify({
  cookies: [{ name: "better-auth.session_token", value: secret, domain: "example.invalid" }],
  origins: [],
});
function fixtureGit(directory: string, args: string[]) {
  const result = spawnSync("git", args, { cwd: directory, encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error("Git fixture operation failed");
}
function createFixture() {
  const directory = mkdtempSync(join(tmpdir(), "cf080-git-"));
  mkdirSync(join(directory, "scripts"));
  mkdirSync(join(directory, "tests/e2e"), { recursive: true });
  copyFileSync(
    "scripts/audit-browser-auth-state.mjs",
    join(directory, "scripts/audit-browser-auth-state.mjs"),
  );
  writeFileSync(
    join(directory, ".gitignore"),
    "/tests/e2e/.auth-state*.json\n/test-results\n/playwright-report\n",
  );
  fixtureGit(directory, ["init", "--quiet"]);
  return directory;
}
function commit(directory: string) {
  fixtureGit(directory, ["add", "."]);
  fixtureGit(directory, [
    "-c",
    "user.name=CF080 Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "-m",
    "fixture",
  ]);
}
function cleanup(directory: string) {
  if (
    dirname(resolve(directory)) !== resolve(tmpdir()) ||
    !basename(directory).startsWith("cf080-git-")
  )
    throw new Error("Unsafe fixture cleanup");
  rmSync(directory, { recursive: true, force: true });
}
describe("CF-080 ignore coverage and structural detection", () => {
  it.each([
    "tests/e2e/.auth-state.json",
    "tests/e2e/.auth-state.chromium.json",
    "tests/e2e/.auth/admin.json",
    "playwright/.auth/user.json",
    ".claudetests/e2e/.auth-state.json",
    "test-results/trace.zip",
    "playwright-report/index.html",
  ])("ignores generated private path %s", (path) => {
    expect(
      spawnSync("git", ["check-ignore", "--no-index", "--quiet", "--", path], { windowsHide: true })
        .status,
    ).toBe(0);
    expect(sensitiveBrowserPath(path)).toBe(true);
  });
  it.each([
    "tests/e2e/global-setup.ts",
    "tests/e2e/auth.spec.ts",
    "playwright.config.ts",
    "scripts/audit-browser-auth-state.mjs",
  ])("keeps source %s eligible for version control", (path) => {
    expect(
      spawnSync("git", ["check-ignore", "--no-index", "--quiet", "--", path], { windowsHide: true })
        .status,
    ).toBe(1);
  });
  it("recognizes cookies, local-storage state and JSONL network headers without echoing values", () => {
    expect(containsBrowserState(state)).toBe(true);
    expect(
      containsBrowserState(
        JSON.stringify({
          cookies: [],
          origins: [
            { origin: "https://example.invalid", localStorage: [{ name: "auth", value: secret }] },
          ],
        }),
      ),
    ).toBe(true);
    expect(
      containsBrowserState(
        `invalid line\n${JSON.stringify({ type: "resource-snapshot", request: { headers: [{ name: "Authorization", value: secret }] } })}`,
      ),
    ).toBe(true);
    expect(containsBrowserState('{"cookies":[],"origins":[]}')).toBe(false);
    expect(containsBrowserState(`const value = ${state};`)).toBe(false);
    expect(containsBrowserState('{"name":"package","value":"not-a-cookie"}')).toBe(false);
  });
  it("keeps legacy state ignored while E2E uses owned ephemeral state", () => {
    expect(readFileSync("playwright.config.ts", "utf8")).toContain(
      "storageState: fixture.statePath",
    );
    expect(readFileSync("tests/e2e/global-setup.ts", "utf8")).toContain("fixture.statePath");
    expect(
      spawnSync("git", ["check-ignore", "--quiet", "tests/e2e/.auth-state.json"], {
        windowsHide: true,
      }).status,
    ).toBe(0);
  });
});
describe("CF-080 counts-only Git/artifact audit", () => {
  it("detects state deleted from HEAD but retained in history, and inventories ignored local artifacts", () => {
    const directory = createFixture();
    try {
      writeFileSync(join(directory, "neutral-backup.json"), state);
      commit(directory);
      unlinkSync(join(directory, "neutral-backup.json"));
      commit(directory);
      writeFileSync(join(directory, "tests/e2e/.auth-state.json"), state);
      mkdirSync(join(directory, "test-results"));
      writeFileSync(join(directory, "test-results/trace.zip"), Buffer.from("opaque fixture"));
      const result = spawnSync(
        process.execPath,
        [join(directory, "scripts/audit-browser-auth-state.mjs")],
        { cwd: directory, encoding: "utf8", windowsHide: true },
      );
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).not.toContain(secret);
      const counts = JSON.parse(result.stdout);
      expect(counts).toMatchObject({
        ignoreRuleActive: true,
        trackedSensitivePaths: 0,
        trackedWorkingBrowserStateFiles: 0,
        historyBrowserStateBlobs: 1,
        localBrowserStateFiles: 1,
        ignoredLocalBrowserStateFiles: 1,
        unignoredLocalBrowserStateFiles: 0,
        archivesRequiringReview: 1,
      });
    } finally {
      cleanup(directory);
    }
  });
  it("rejects force-added state despite a matching ignore rule", () => {
    const directory = createFixture();
    try {
      writeFileSync(join(directory, "tests/e2e/.auth-state.json"), state);
      fixtureGit(directory, ["add", "--force", "tests/e2e/.auth-state.json"]);
      commit(directory);
      const result = spawnSync(
        process.execPath,
        [join(directory, "scripts/audit-browser-auth-state.mjs")],
        { cwd: directory, encoding: "utf8", windowsHide: true },
      );
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).not.toContain(secret);
      expect(JSON.parse(result.stdout)).toMatchObject({
        trackedSensitivePaths: 1,
        trackedWorkingBrowserStateFiles: 1,
        historicalSensitivePaths: 1,
        historyBrowserStateBlobs: 1,
      });
    } finally {
      cleanup(directory);
    }
  });
  it("runs history auditing in CI with full checkout history", () => {
    const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
    expect(workflow).toContain("fetch-depth: 0");
    expect(workflow).toContain("node scripts/audit-browser-auth-state.mjs");
  });
});
