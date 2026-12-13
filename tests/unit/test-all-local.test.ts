// @vitest-environment node
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { baselineEnvironment } from "../../scripts/verification/snapshot.mjs";

describe("complete local test runner admission", () => {
  it.each([
    { args: ["--filter=invoice"], message: "accepts no filters or overrides" },
    { args: [], message: "Opt in to disposable database tests" },
  ])("fails before running tests for $message", ({ args, message }) => {
    const result = spawnSync(
      process.execPath,
      ["scripts/verification/test-all-local.mjs", ...args],
      {
        cwd: process.cwd(),
        env: {
          ...baselineEnvironment(process.env),
          NODE_ENV: "test",
          DATABASE_URL: "postgresql://private.invalid/application",
        },
        encoding: "utf8",
        windowsHide: true,
        timeout: 10000,
      },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
    expect(result.stdout).not.toContain("Local test stage:");
    expect(result.stderr).not.toContain("private.invalid");
  });
});
