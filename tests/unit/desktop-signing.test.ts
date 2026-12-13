// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  assertReleaseEnvironment,
  developmentEnvironment,
  releaseRequirements,
} from "../../scripts/desktop-release-policy.mjs";
import { verifyAppleSignature, runNative } from "../../scripts/verify-desktop-release.mjs";
const require = createRequire(import.meta.url);
require("app-builder-lib");
const { getConfig, validateConfiguration } = require("app-builder-lib/out/util/config/config");
const { DebugLogger } = require("builder-util");
const { load } = require("js-yaml");
const secret = "private-signing-secret-sentinel";
const certificate = Buffer.concat([Buffer.from([0x30]), Buffer.alloc(128)]).toString("base64");
const macEnv = {
  CSC_LINK: certificate,
  CSC_KEY_PASSWORD: secret,
  APPLE_API_KEY: "/private/key.p8",
  APPLE_API_KEY_ID: "ABC1234567",
  APPLE_API_ISSUER: "12345678-abcd-1234-abcd-123456789abc",
  APPLE_TEAM_ID: "ABCDEFGHIJ",
};
const winEnv = {
  WIN_CSC_LINK: certificate,
  WIN_CSC_KEY_PASSWORD: secret,
  WIN_SIGNER_THUMBPRINT: "a".repeat(40),
};
describe("CF-079 signed/development separation", () => {
  it("loads the real inherited configs with signed release defaults and isolated unsigned output", async () => {
    const release = await getConfig(process.cwd(), "desktop/electron-builder.release.mjs");
    const dev = await getConfig(process.cwd(), "desktop/electron-builder.development.mjs");
    await validateConfiguration(release, new DebugLogger(false));
    await validateConfiguration(dev, new DebugLogger(false));
    expect(release.forceCodeSigning).toBe(true);
    expect(release.mac).toMatchObject({
      hardenedRuntime: true,
      notarize: true,
      entitlements: "desktop/entitlements.mac.plist",
    });
    expect(release.win).toMatchObject({
      signAndEditExecutable: true,
      signExecutable: true,
      verifyUpdateCodeSignature: true,
    });
    expect(dev).toMatchObject({
      forceCodeSigning: false,
      directories: { output: "desktop/dist-development" },
      mac: { identity: null, notarize: false },
      win: { signExecutable: false },
    });
    expect(release.directories.output).toBe("desktop/dist-installer");
  });
  it.each(["mac", "win"])("requires every %s credential without disclosing values", (platform) => {
    const env = platform === "mac" ? macEnv : winEnv;
    for (const key of releaseRequirements(platform)) {
      const missing = { ...env, [key]: "" };
      try {
        assertReleaseEnvironment(
          platform,
          missing,
          platform === "mac" ? "darwin" : "win32",
          () => true,
        );
        throw new Error("Expected rejection");
      } catch (error) {
        expect((error as Error).message).toContain(key);
        expect((error as Error).message).not.toContain(secret);
      }
    }
    expect(() =>
      assertReleaseEnvironment(platform, env, platform === "mac" ? "darwin" : "win32", () => true),
    ).not.toThrow();
  });
  it("rejects cross-platform, ad-hoc, disabled and invalid signer configurations", () => {
    expect(() =>
      assertReleaseEnvironment(
        "win",
        { ...winEnv, WIN_CSC_LINK: "https://private-certificate.example/secret" },
        "win32",
      ),
    ).toThrow("base64-encoded PKCS#12");
    expect(() => assertReleaseEnvironment("mac", macEnv, "win32", () => true)).toThrow(
      "native platform",
    );
    expect(() =>
      assertReleaseEnvironment("mac", { ...macEnv, CSC_NAME: "-" }, "darwin", () => true),
    ).toThrow("ad-hoc");
    expect(() =>
      assertReleaseEnvironment("win", { ...winEnv, CSC_IDENTITY_AUTO_DISCOVERY: "false" }, "win32"),
    ).toThrow("disabled");
    expect(() =>
      assertReleaseEnvironment("win", { ...winEnv, WIN_SIGNER_THUMBPRINT: secret }, "win32"),
    ).toThrow("thumbprint");
    expect(() => assertReleaseEnvironment("mac", macEnv, "darwin", () => false)).toThrow("Apple");
    expect(() => releaseRequirements("linux")).toThrow("mac and win only");
  });
  it("removes signing/notary credentials from development child environments", () => {
    const env = developmentEnvironment({
      ...macEnv,
      ...winEnv,
      CSC_NAME: "-",
      NODE_ENV: "development",
    });
    expect(env.CSC_IDENTITY_AUTO_DISCOVERY).toBe("false");
    expect(env.NODE_ENV).toBe("development");
    for (const key of ["CSC_LINK", "WIN_CSC_LINK", "APPLE_API_KEY", "CSC_NAME"])
      expect(env[key]).toBeUndefined();
    expect(JSON.stringify(env)).not.toContain(secret);
  });
  it("fails preflight before packaging when credentials are absent", () => {
    const env = developmentEnvironment(process.env);
    delete env.CSC_IDENTITY_AUTO_DISCOVERY;
    const result = spawnSync(
      process.execPath,
      ["scripts/package-desktop.mjs", "check", "win", "x64"],
      { env: { ...env, NODE_ENV: "test" }, encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Release preflight failed");
    expect(result.stdout).not.toContain("electron-builder");
  });
});
describe("CF-079 native verification policy", () => {
  const identity =
    "Authority=Developer ID Application: Example (ABCDEFGHIJ)\nTeamIdentifier=ABCDEFGHIJ\nflags=0x10000(runtime)\n";
  it("requires codesign, the expected Apple team, hardened runtime, both staples and Gatekeeper", () => {
    const run = vi.fn((command) => (command === "codesign" ? identity : ""));
    verifyAppleSignature("/app", "/image.dmg", "ABCDEFGHIJ", run);
    expect(run).toHaveBeenCalledWith("codesign", ["--verify", "--strict", "--deep", "/app"]);
    expect(run).toHaveBeenCalledWith("xcrun", ["stapler", "validate", "/app"]);
    expect(run).toHaveBeenCalledWith("xcrun", ["stapler", "validate", "/image.dmg"]);
    expect(run).toHaveBeenCalledWith("spctl", [
      "--assess",
      "--type",
      "execute",
      "--verbose=4",
      "/app",
    ]);
  });
  it.each([
    "TeamIdentifier=OTHERTEAM1\nAuthority=Developer ID Application: Example\nflags=runtime",
    "TeamIdentifier=ABCDEFGHIJ\nAuthority=Developer ID Application: Example",
    "TeamIdentifier=ABCDEFGHIJ\nAuthority=adhoc\nflags=runtime",
  ])("rejects invalid/ad-hoc identity or runtime evidence", (output) => {
    expect(() => verifyAppleSignature("/app", "/image.dmg", "ABCDEFGHIJ", () => output)).toThrow();
  });
  it("rejects a failed native command without exposing its diagnostics", () => {
    expect(() =>
      runNative(process.execPath, ["-e", `process.stderr.write('${secret}');process.exit(1)`]),
    ).toThrow("Release verification command failed");
  });
  it("checks Windows installer and packaged executable for trusted timestamped Authenticode", () => {
    const script = readFileSync("scripts/verify-windows-signature.ps1", "utf8");
    for (const required of [
      "$Installer, $Executable",
      "Get-AuthenticodeSignature",
      "$signature.Status -ne 'Valid'",
      "TimeStamperCertificate",
      "WIN_SIGNER_THUMBPRINT",
    ])
      expect(script).toContain(required);
  });
  it("does not publish candidates or make signing credentials available on pull requests", () => {
    const workflow = load(readFileSync(".github/workflows/desktop-signed-candidate.yml", "utf8"));
    expect(workflow.on).toEqual({ workflow_dispatch: null });
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs["signed-candidate"].environment).toBe("desktop-release");
    expect(workflow.jobs["signed-candidate"].strategy.matrix.include).toHaveLength(3);
    expect(readFileSync("scripts/package-desktop.mjs", "utf8")).toContain('"never"');
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts["desktop:package:win"]).toContain("release win");
    expect(pkg.scripts["desktop:package:mac"]).toContain("release mac");
    expect(pkg.scripts["desktop:package:dev"]).toContain("development");
  });
  it("uses the native-verified Node/npm resolver before installing the frozen lockfile", () => {
    const workflow = load(readFileSync(".github/workflows/desktop-signed-candidate.yml", "utf8"));
    const steps = workflow.jobs["signed-candidate"].steps;
    const setup = steps.findIndex((step: { uses?: string }) =>
      step.uses?.startsWith("actions/setup-node@"),
    );
    const resolver = steps.findIndex(
      (step: { run?: string }) => step.run === "npm install --global npm@11.13.0",
    );
    const install = steps.findIndex((step: { run?: string }) => step.run === "npm ci");
    expect(steps[setup].with["node-version"]).toBe("24.17.0");
    expect(resolver).toBeGreaterThan(setup);
    expect(install).toBeGreaterThan(resolver);
    expect(steps.some((step: { run?: string }) => step.run === "npm install")).toBe(false);
  });
});
