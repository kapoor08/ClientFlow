import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertReleaseEnvironment, developmentEnvironment } from "./desktop-release-policy.mjs";
import { verifyRelease } from "./verify-desktop-release.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const [
  mode,
  platform = { darwin: "mac", win32: "win", linux: "linux" }[process.platform],
  requested = platform === "mac" ? "all" : "x64",
] = process.argv.slice(2);
try {
  if (
    !["release", "development", "check"].includes(mode) ||
    !["mac", "win", "linux"].includes(platform) ||
    !(requested === "x64" || (platform === "mac" && ["arm64", "all"].includes(requested)))
  )
    throw new Error(
      "Usage: package-desktop.mjs release|development|check mac|win|linux x64|arm64|all",
    );
  const release = mode !== "development";
  if (release) assertReleaseEnvironment(platform);
  if (mode === "check") {
    console.log("Release preflight passed.");
    process.exit(0);
  }
  const env = release ? { ...process.env, DEBUG: "" } : developmentEnvironment();
  const run = (args) => {
    const child = spawnSync(process.execPath, args, {
      cwd: root,
      env,
      stdio: "inherit",
      windowsHide: true,
    });
    if (child.status !== 0) throw new Error("Desktop packaging step failed.");
  };
  run([require.resolve("typescript/bin/tsc"), "-p", "desktop/tsconfig.json"]);
  const arches = requested === "all" ? ["x64", "arm64"] : [requested];
  run([
    require.resolve("electron-builder/out/cli/cli.js"),
    "--config",
    `desktop/electron-builder.${release ? "release" : "development"}.mjs`,
    `--${platform}`,
    ...arches.map((arch) => `--${arch}`),
    "--publish",
    "never",
  ]);
  if (release) {
    if (platform === "mac") {
      const { notarize } = require("@electron/notarize");
      const manifest = require("../shared/desktop-artifacts.json");
      for (const arch of arches)
        await notarize({
          appPath: join(root, "desktop/dist-installer", manifest.mac[arch]),
          appleApiKey: env.APPLE_API_KEY,
          appleApiKeyId: env.APPLE_API_KEY_ID,
          appleApiIssuer: env.APPLE_API_ISSUER,
        });
    }
    for (const arch of arches) await verifyRelease(platform, arch, env);
    console.log("Signed artifacts verified; checksums generated. No release was published.");
  }
} catch (error) {
  // Preflight messages contain configuration names only. Provider/child
  // exceptions may contain credentials; never print those messages/stacks.
  if (mode === "check")
    console.error(
      "Release preflight failed: required native platform/signing configuration is unavailable or invalid.",
    );
  else
    console.error(
      "Desktop package/release verification failed. Check configured signing credentials and native verification requirements.",
    );
  void error;
  process.exitCode = 1;
}
