// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  assertManifestLock,
  safeSnapshotPath,
  baselineEnvironment,
} from "../../scripts/verification/snapshot.mjs";

describe("CF-098 verification snapshot admission", () => {
  it("requires exact manifest/lock dependency agreement before any installation", () => {
    const manifest = { dependencies: { a: "1.0.0" }, devDependencies: { b: "2.0.0" } };
    const lock = { lockfileVersion: 3, packages: { "": structuredClone(manifest) } };
    expect(() => assertManifestLock(manifest, lock)).not.toThrow();
    lock.packages[""].dependencies.a = "2.0.0";
    expect(() => assertManifestLock(manifest, lock)).toThrow("disagreement");
    expect(() => assertManifestLock(manifest, {})).toThrow("lockfile");
  });
  it.each([
    ".env",
    ".env.local",
    "tests/.env.production",
    "node_modules/a.js",
    ".git/config",
    ".next/server.js",
    "test-results/report.json",
    "coverage/report.json",
    "tests/e2e/.auth/state.json",
    "private.pfx",
    ".aws/credentials",
    ".ssh/id_rsa",
    ".codex/config.toml",
    ".agents/settings.json",
    ".npmrc",
    ".ENV.local",
    "nested/.git/config",
    "../escape",
    "C:/escape",
    "\\escape",
    "",
  ])("rejects private/generated/escaping path %s", (path) => {
    expect(safeSnapshotPath(path)).toBe(false);
  });
  it.each([
    ".env.example",
    "scripts/coverage/policy.mjs",
    "app/layout.tsx",
    "tests/unit/auth.test.ts",
    ".github/workflows/ci.yml",
  ])("preserves maintained source %s", (path) => {
    expect(safeSnapshotPath(path)).toBe(true);
  });
  it("does not inherit application credentials, preload flags or provider configuration", () => {
    const env = baselineEnvironment({
      PATH: "tools",
      DATABASE_URL: "private",
      STRIPE_SECRET_KEY: "private",
      NODE_OPTIONS: "--require=untrusted",
      HTTPS_PROXY: "private",
    });
    expect(env).toEqual({
      PATH: "tools",
      CI: "true",
      NEXT_TELEMETRY_DISABLED: "1",
      BETTER_AUTH_TELEMETRY: "0",
      DO_NOT_TRACK: "1",
      DRIZZLE_LOG_QUERIES: "0",
    });
  });
});
