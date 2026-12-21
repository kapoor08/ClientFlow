// @vitest-environment node
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve, basename } from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import manifest from "../../shared/desktop-artifacts.json";
import { desktopConfig, desktopInstallers } from "../../config/desktop";
import { buildProvenance } from "../../scripts/verify-macos-artifact.mjs";
const require = createRequire(import.meta.url);
const { load } = require("js-yaml");
const { PlatformPackager } = require("app-builder-lib");
const { Arch } = require("builder-util");
const builder = load(readFileSync("desktop/electron-builder.yml", "utf8"));
describe("CF-078 real electron-builder artifact expansion", () => {
  it.each([
    ["mac", "x64", "dmg"],
    ["mac", "arm64", "dmg"],
    ["win", "x64", "exe"],
    ["linux", "x64", "AppImage"],
  ] as const)("matches the download manifest for %s %s", (os, arch, ext) => {
    const packager = Object.create(PlatformPackager.prototype);
    Object.assign(packager, {
      info: { config: builder },
      platformSpecificBuildOptions: builder[os],
      platform: { buildConfigurationKey: os },
      appInfo: {
        name: "clientflow",
        productName: "ClientFlow",
        productFilename: "ClientFlow",
        sanitizedProductName: "ClientFlow",
        version: "0.1.0",
      },
    });
    const name = packager.expandArtifactNamePattern(undefined, ext, Arch[arch]);
    expect(name).toBe((manifest[os] as Record<string, string>)[arch]);
    expect(
      new URL((desktopConfig.downloads[os] as Record<string, string>)[arch]).pathname.endsWith(
        `/${name}`,
      ),
    ).toBe(true);
  });
  it("explicitly builds both Mac architectures and advertises only configured targets", () => {
    expect(builder.mac.target).toEqual([{ target: "dmg", arch: ["x64", "arm64"] }]);
    expect(builder.win.target).toEqual([{ target: "nsis", arch: ["x64"] }]);
    expect(builder.linux.target).toEqual([{ target: "AppImage", arch: ["x64"] }]);
    const names = Object.values(manifest).flatMap(Object.values);
    expect(new Set(names).size).toBe(names.length);
    expect(desktopInstallers).toHaveLength(names.length);
    for (const item of desktopInstallers)
      expect(item.url).toContain((manifest[item.os] as Record<string, string>)[item.arch]);
  });
  it("keeps native verification jobs for both DMGs without publishing", () => {
    const workflow = load(readFileSync(".github/workflows/desktop-macos-artifacts.yml", "utf8"));
    expect(workflow.jobs.package["runs-on"]).toBe("${{ matrix.runner }}");
    expect(workflow.jobs.package.strategy.matrix.include).toEqual([
      { arch: "x64", runner: "macos-15-intel" },
      { arch: "arm64", runner: "macos-15-intel" },
    ]);
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(builder.files).toContain("!node_modules/**/*");
    expect(
      workflow.jobs.package.steps.find((step: { run?: string }) =>
        step.run?.startsWith("npx electron-builder"),
      ).run,
    ).toContain("--config.npmRebuild=false");
    expect(workflow.on.push.branches).toEqual(["codex/cf-078-native-verification-*"]);
    expect(
      workflow.jobs.package.steps.some((step: { run?: string }) =>
        step.run?.includes("--publish never"),
      ),
    ).toBe(true);
    expect(
      workflow.jobs.package.steps.some((step: { run?: string }) =>
        step.run?.includes("scripts/verify-macos-artifact.mjs"),
      ),
    ).toBe(true);
  });
  it("installs with the validated Node/npm toolchain before consuming the override-bearing lockfile", () => {
    const workflow = load(readFileSync(".github/workflows/desktop-macos-artifacts.yml", "utf8"));
    const steps = workflow.jobs.package.steps;
    const node = steps.find((step: { uses?: string }) =>
      step.uses?.startsWith("actions/setup-node@"),
    );
    expect(node.with["node-version"]).toBe("24.17.0");
    const resolver = steps.findIndex(
      (step: { run?: string }) => step.run === "npm install --global npm@11.13.0",
    );
    expect(resolver).toBeGreaterThan(-1);
    expect(resolver).toBeLessThan(
      steps.findIndex((step: { run?: string }) => step.run === "npm ci"),
    );
  });
});
describe("CF-078 native artifact verification", () => {
  it.each(["x64", "arm64"] as const)(
    "checks the named %s image and mounted executable architecture",
    async (arch) => {
      const { verifyMacArtifact } = await import("../../scripts/verify-macos-artifact.mjs");
      const directory = mkdtempSync(join(tmpdir(), "cf078-fixture-"));
      const fake = Buffer.alloc(1024);
      fake.write("koly", 512);
      try {
        writeFileSync(join(directory, manifest.mac[arch]), fake);
        const report = await verifyMacArtifact({ arch, directory }, async () =>
          arch === "x64" ? "x86_64" : "arm64",
        );
        expect(report).toMatchObject({ arch, file: manifest.mac[arch], bytes: 1024 });
        expect(report.sha256).toMatch(/^[a-f0-9]{64}$/);
        await expect(
          verifyMacArtifact({ arch, directory }, async () => "wrong-architecture"),
        ).rejects.toThrow("Architecture mismatch");
        fake.fill(0);
        writeFileSync(join(directory, manifest.mac[arch]), fake);
        await expect(verifyMacArtifact({ arch, directory }, async () => "arm64")).rejects.toThrow(
          "not a UDIF",
        );
      } finally {
        if (
          dirname(resolve(directory)) !== resolve(tmpdir()) ||
          !basename(directory).startsWith("cf078-fixture-")
        )
          throw new Error("Unsafe fixture cleanup path");
        rmSync(directory, { recursive: true });
      }
    },
  );
  it("rejects missing assets and unsupported architecture requests", async () => {
    const { verifyMacArtifact } = await import("../../scripts/verify-macos-artifact.mjs");
    await expect(verifyMacArtifact({ arch: "universal", directory: "." })).rejects.toThrow(
      "Expected x64 or arm64",
    );
    await expect(
      verifyMacArtifact({ arch: "arm64", directory: "test-results/no-artifacts" }),
    ).rejects.toThrow();
  });
});

describe("CF-078 native report provenance", () => {
  const commit = "a".repeat(40);
  const env = {
    GITHUB_ACTIONS: "true",
    GITHUB_SHA: commit,
    GITHUB_REPOSITORY: "kapoor08/clientflow",
    GITHUB_RUN_ID: "12345",
    GITHUB_RUN_ATTEMPT: "2",
    RUNNER_OS: "macOS",
    RUNNER_ARCH: "ARM64",
  };
  it("records the actual source commit, run attempt and runner without confusing runner and artifact CPU", () => {
    expect(buildProvenance(env, { commit, clean: true })).toEqual({
      kind: "github-actions",
      repository: "kapoor08/clientflow",
      sourceCommit: commit,
      cleanCheckout: true,
      runId: "12345",
      runAttempt: "2",
      runnerOs: "macOS",
      runnerArchitecture: "ARM64",
    });
  });
  it.each([
    ["GITHUB_SHA", "invalid"],
    ["GITHUB_REPOSITORY", "https://example.invalid/repo"],
    ["GITHUB_RUN_ID", ""],
    ["GITHUB_RUN_ATTEMPT", "0"],
    ["RUNNER_OS", "Windows"],
    ["RUNNER_ARCH", "unknown"],
  ])("rejects invalid workflow field %s", (name, value) => {
    expect(() => buildProvenance({ ...env, [name]: value }, { commit, clean: true })).toThrow(
      "clean checkout",
    );
  });
  it("rejects reports from a different commit or modified checkout", () => {
    expect(() => buildProvenance(env, { commit: "b".repeat(40), clean: true })).toThrow(
      "clean checkout",
    );
    expect(() => buildProvenance(env, { commit, clean: false })).toThrow("clean checkout");
  });
  it("labels manual builds without implying a GitHub run", () => {
    expect(buildProvenance({}, { commit, clean: false })).toEqual({
      kind: "manual",
      sourceCommit: commit,
      cleanCheckout: false,
    });
    expect(buildProvenance({}, { commit: null, clean: false })).toEqual({
      kind: "manual",
      sourceCommit: null,
      cleanCheckout: false,
    });
  });
});
