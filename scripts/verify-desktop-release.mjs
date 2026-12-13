import { spawnSync } from "node:child_process";
import { createReadStream, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withMountedDmg, verifyMacArtifact } from "./verify-macos-artifact.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "shared/desktop-artifacts.json"), "utf8"));

export function runNative(command, args, env = process.env) {
  const result = spawnSync(command, args, { encoding: "utf8", env, windowsHide: true });
  if (result.status !== 0) throw new Error(`Release verification command failed: ${command}.`);
  return `${result.stdout || ""}\n${result.stderr || ""}`;
}
export function verifyAppleSignature(app, image, team, run = runNative) {
  run("codesign", ["--verify", "--strict", "--deep", app]);
  const identity = run("codesign", ["--display", "--verbose=4", app]);
  if (
    !identity.split(/\r?\n/).includes(`TeamIdentifier=${team}`) ||
    !/^Authority=Developer ID Application:/m.test(identity)
  )
    throw new Error("Unexpected Apple signing identity.");
  if (!/flags=.*\bruntime\b/.test(identity))
    throw new Error("Hardened runtime signature is required.");
  run("xcrun", ["stapler", "validate", app]);
  run("xcrun", ["stapler", "validate", image]);
  run("spctl", ["--assess", "--type", "execute", "--verbose=4", app]);
}
export async function checksum(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
export async function verifyRelease(platform, arch, env = process.env) {
  const directory = join(root, "desktop/dist-installer");
  let report;
  if (platform === "mac") {
    report = await verifyMacArtifact({ arch, directory }, (image) =>
      withMountedDmg(image, (mount) => {
        const app = join(mount, "ClientFlow.app");
        verifyAppleSignature(app, image, env.APPLE_TEAM_ID);
        return runNative("lipo", ["-archs", join(app, "Contents/MacOS/ClientFlow")]).trim();
      }),
    );
  } else if (platform === "win" && arch === "x64") {
    runNative(
      "powershell.exe",
      [
        "-NoProfile",
        "-File",
        join(root, "scripts/verify-windows-signature.ps1"),
        "-Installer",
        join(directory, manifest.win.x64),
        "-Executable",
        join(directory, "win-unpacked/ClientFlow.exe"),
      ],
      env,
    );
    report = {
      file: manifest.win.x64,
      arch,
      sha256: await checksum(join(directory, manifest.win.x64)),
    };
  } else throw new Error("Unsupported release platform/architecture.");
  const name = `release-verification-${platform}-${arch}.json`;
  writeFileSync(
    join(directory, name),
    JSON.stringify(
      {
        ...report,
        version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version,
        sourceRevision: env.GITHUB_SHA || null,
        verifiedAt: new Date().toISOString(),
        signatureVerified: true,
        ...(platform === "mac" ? { notarizationVerified: true } : {}),
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(directory, `SHA256SUMS-${platform}-${arch}.txt`),
    `${report.sha256}  ${report.file}\n`,
  );
  return report;
}
