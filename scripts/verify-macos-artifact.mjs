import { createHash } from "node:crypto";
import {
  createReadStream,
  openSync,
  readSync,
  closeSync,
  statSync,
  readFileSync,
  mkdtempSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const artifacts = JSON.parse(readFileSync(join(root, "shared/desktop-artifacts.json"), "utf8"));

function readCheckout() {
  try {
    const options = {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    };
    return {
      commit: execFileSync("git", ["rev-parse", "HEAD"], options).trim(),
      clean:
        execFileSync(
          "git",
          ["status", "--porcelain", "--untracked-files=normal"],
          options,
        ).trim() === "",
    };
  } catch {
    return { commit: null, clean: false };
  }
}

/** Context for reviewing a report, not a cryptographic build attestation.
 * @param {Readonly<Record<string, string | undefined>>} [env]
 * @param {{commit: string | null, clean: boolean}} [checkout]
 */
export function buildProvenance(env = process.env, checkout = readCheckout()) {
  if (env.GITHUB_ACTIONS !== "true")
    return { kind: "manual", sourceCommit: checkout.commit, cleanCheckout: checkout.clean };
  if (
    !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || "") ||
    !/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY || "") ||
    !/^[1-9]\d*$/.test(env.GITHUB_RUN_ID || "") ||
    !/^[1-9]\d*$/.test(env.GITHUB_RUN_ATTEMPT || "") ||
    env.RUNNER_OS !== "macOS" ||
    !["X64", "ARM64"].includes(env.RUNNER_ARCH) ||
    checkout.commit !== env.GITHUB_SHA ||
    !checkout.clean
  )
    throw new Error(
      "GitHub DMG verification requires a clean checkout matching valid workflow metadata.",
    );
  return {
    kind: "github-actions",
    repository: env.GITHUB_REPOSITORY,
    sourceCommit: checkout.commit,
    cleanCheckout: true,
    runId: env.GITHUB_RUN_ID,
    runAttempt: env.GITHUB_RUN_ATTEMPT,
    runnerOs: env.RUNNER_OS,
    runnerArchitecture: env.RUNNER_ARCH,
  };
}

export async function withMountedDmg(image, inspect) {
  if (process.platform !== "darwin")
    throw new Error("Native DMG verification requires macOS (hdiutil and lipo).");
  const mount = mkdtempSync(join(tmpdir(), "clientflow-dmg-"));
  let attached = false;
  try {
    execFileSync("hdiutil", ["attach", "-readonly", "-nobrowse", "-mountpoint", mount, image], {
      stdio: "pipe",
    });
    attached = true;
    return await inspect(mount);
  } finally {
    if (attached) execFileSync("hdiutil", ["detach", mount], { stdio: "pipe" });
    rmdirSync(mount); // Empty mount directory only; never recursively delete a mounted image.
  }
}

function inspectDmgArchitecture(image) {
  return withMountedDmg(image, (mount) =>
    execFileSync("lipo", ["-archs", join(mount, "ClientFlow.app/Contents/MacOS/ClientFlow")], {
      encoding: "utf8",
    }).trim(),
  );
}

export async function verifyMacArtifact({ arch, directory }, inspect = inspectDmgArchitecture) {
  if (!["x64", "arm64"].includes(arch)) throw new Error("Expected x64 or arm64.");
  const name = artifacts.mac[arch];
  const image = join(resolve(directory), name);
  const stat = statSync(image);
  if (!stat.isFile() || stat.size < 512) throw new Error("Missing or empty DMG artifact.");
  const descriptor = openSync(image, "r");
  const signature = Buffer.alloc(4);
  try {
    readSync(descriptor, signature, 0, 4, stat.size - 512);
  } finally {
    closeSync(descriptor);
  }
  if (signature.toString("ascii") !== "koly") throw new Error("Artifact is not a UDIF disk image.");
  const actual = await inspect(image);
  const expected = arch === "x64" ? "x86_64" : "arm64";
  if (actual !== expected)
    throw new Error(`Architecture mismatch: expected ${expected}, received ${actual}.`);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(image)) hash.update(chunk);
  return {
    file: name,
    arch,
    binaryArchitecture: actual,
    bytes: stat.size,
    sha256: hash.digest("hex"),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arch = process.argv[2],
    directory = process.argv[3] || join(root, "desktop/dist-installer");
  const provenance = buildProvenance();
  const report = { ...(await verifyMacArtifact({ arch, directory })), provenance };
  writeFileSync(
    join(resolve(directory), `verification-mac-${arch}.json`),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
}
