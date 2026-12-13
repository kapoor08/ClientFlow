// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { offlineEnvironment } from "../../scripts/auth/policy.mjs";
const { load } = createRequire(import.meta.url)("js-yaml");

describe("CF-095 auth runner publication boundary", () => {
  it.each([
    "version-mismatch",
    "baseline-mismatch",
    "nondeterministic",
    "ci-metadata-mismatch",
    "success",
  ])("does not leave stale approval artifacts after %s", (scenario) => {
    const directory = mkdtempSync(join(tmpdir(), "clientflow-auth-runner-test-"));
    try {
      const json = (path: string, value: unknown) =>
        writeFileSync(join(directory, path), JSON.stringify(value));
      mkdirSync(join(directory, "scripts/auth"), { recursive: true });
      mkdirSync(join(directory, "test-results/auth"), { recursive: true });
      for (const name of ["run.mjs", "policy.mjs"])
        writeFileSync(join(directory, "scripts/auth", name), readFileSync(`scripts/auth/${name}`));
      const version = "1.7.25";
      const pkg = {
        dependencies: { "better-auth": version },
        devDependencies: { auth: version },
      };
      const packages: Record<string, unknown> = { "": pkg };
      for (const name of ["better-auth", "@better-auth/core", "auth"]) {
        mkdirSync(join(directory, "node_modules", name), { recursive: true });
        packages[`node_modules/${name}`] = { version };
        json(`node_modules/${name}/package.json`, {
          version: scenario === "version-mismatch" && name === "auth" ? "1.7.24" : version,
        });
      }
      json("package.json", pkg);
      json("package-lock.json", { lockfileVersion: 3, packages });
      writeFileSync(join(directory, "scripts/auth/expected-schema.txt"), "reviewed\n");
      mkdirSync(join(directory, "node_modules/auth/dist"), { recursive: true });
      // A controlled CLI exercises runner failure paths; the separate hosted
      // clean-install check executes the actual locked Better Auth CLI.
      writeFileSync(
        join(directory, "node_modules/auth/dist/index.mjs"),
        `
          import fs from 'node:fs';
          const count=fs.existsSync('count')?Number(fs.readFileSync('count','utf8'))+1:1;
          fs.writeFileSync('count',String(count));
          const changed=${JSON.stringify(scenario)}==='baseline-mismatch'||(${JSON.stringify(scenario)}==='nondeterministic'&&count===2);
          fs.writeFileSync(process.argv[process.argv.indexOf('--output')+1],changed?'changed\\n':'reviewed\\n');
        `,
      );
      const output = join(directory, "test-results/auth");
      writeFileSync(join(output, "schema.ts"), "stale-candidate");
      writeFileSync(join(output, "check-report.json"), '{"stale":true}');
      const result = spawnSync(
        process.execPath,
        [join(directory, "scripts/auth/run.mjs"), "check"],
        {
          cwd: directory,
          env: {
            ...offlineEnvironment(process.env),
            NODE_ENV: "test",
            ...(scenario === "ci-metadata-mismatch"
              ? {
                  GITHUB_ACTIONS: "true",
                  GITHUB_SHA: "a".repeat(40),
                  GITHUB_RUN_ID: "1",
                  GITHUB_RUN_ATTEMPT: "1",
                  GITHUB_REPOSITORY: "example/repository",
                }
              : {}),
          },
          encoding: "utf8",
          windowsHide: true,
          timeout: 15000,
        },
      );
      expect(result.status).toBe(scenario === "success" ? 0 : 1);
      if (scenario === "success") {
        expect(readFileSync(join(output, "schema.ts"), "utf8")).toBe("reviewed\n");
        const report = JSON.parse(readFileSync(join(output, "check-report.json"), "utf8"));
        expect(report).toMatchObject({
          authVersion: version,
          generations: 2,
          baselineMatched: true,
          context: "manual",
        });
        expect(report.schemaSha256).toBe(report.baselineSha256);
      } else {
        expect(existsSync(join(output, "schema.ts"))).toBe(false);
        expect(existsSync(join(output, "check-report.json"))).toBe(false);
      }
      expect(result.stdout + result.stderr).not.toContain("stale-candidate");
    } finally {
      if (
        dirname(directory) !== tmpdir() ||
        !directory.startsWith(join(tmpdir(), "clientflow-auth-runner-test-"))
      )
        throw new Error("Unexpected auth test cleanup path.");
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("runs a separate frozen clean-install check without bypassing the blocking security gate", () => {
    const workflow = load(readFileSync(".github/workflows/auth-toolchain.yml", "utf8"));
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.on.push.branches).toContain("codex/cf-095-auth-verification-*");
    const steps = workflow.jobs["verify-auth"].steps;
    const install = steps.findIndex(
      (step: { run?: string }) => step.run === "npm ci --ignore-scripts --no-audit --no-fund",
    );
    const verify = steps.findIndex((step: { run?: string }) => step.run === "npm run auth:check");
    expect(install).toBeGreaterThan(0);
    expect(verify).toBeGreaterThan(install);
    expect(steps.some((step: Record<string, unknown>) => step["continue-on-error"])).toBe(false);
    expect(JSON.stringify(workflow)).not.toContain("secrets.");
    const main = load(readFileSync(".github/workflows/ci.yml", "utf8"));
    expect(main.jobs.verify.needs).toBe("dependency-security");
    expect(main.jobs.verify.steps).toContainEqual(
      expect.objectContaining({ run: "npm run auth:check" }),
    );
  });
});
