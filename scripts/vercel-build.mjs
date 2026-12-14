// Build hooks never apply database migrations, including production hooks.
// Use the approved expand-only release job described in docs/DATABASE_RELEASES.md.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);

/** @param {(command: string, args: string[], options: {stdio: "inherit", windowsHide: boolean}) => {status: number | null}} [run] */
export function runVercelBuild(run = spawnSync) {
  // Match npm run build: Next 16 otherwise selects Turbopack by default,
  // which rejects this application's custom Webpack configuration.
  const result = run(
    process.execPath,
    [require.resolve("next/dist/bin/next"), "build", "--webpack"],
    {
      stdio: "inherit",
      windowsHide: true,
    },
  );
  if (result.status !== 0)
    throw new Error("Application build failed. No build-hook migration was attempted.");
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runVercelBuild();
  } catch {
    console.error("Application build failed; database migrations are not part of this hook.");
    process.exitCode = 1;
  }
}
