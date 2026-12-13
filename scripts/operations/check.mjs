import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkInventory, evaluateReadiness } from "./policy.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
try {
  const { catalog, report } = checkInventory(root);
  const [mode, path] = process.argv.slice(2);
  if (mode === "--template" && process.argv.length === 3) {
    const ids = [
      "release",
      "secrets",
      "alerts",
      "backups",
      "drills",
      ...catalog.jobs.map((job) => `schedule/${job.id}`),
    ];
    const output = resolve(root, "test-results/operations/environment.example.json");
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(
      output,
      JSON.stringify(
        {
          version: 1,
          environment: "unverified",
          sourceSha: null,
          checks: ids.map((id) => ({
            id,
            status: "pending",
            owner: null,
            verifiedAt: null,
            evidenceRef: null,
            details: {},
          })),
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
    console.log(
      "Created a nonsecret, pending-only evidence template under test-results/operations.",
    );
  } else if (mode === "--readiness" && path && process.argv.length === 4) {
    const revision = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
    });
    const status = spawnSync("git", ["status", "--porcelain"], {
      cwd: root,
      encoding: "utf8",
      windowsHide: true,
    });
    if (revision.status !== 0 || status.status !== 0)
      throw new Error("Source identity unavailable.");
    const result = evaluateReadiness(
      JSON.parse(readFileSync(resolve(path), "utf8")),
      catalog,
      revision.stdout.trim(),
    );
    const dirtySource = Boolean(status.stdout.trim());
    console.log(
      JSON.stringify({
        ...result,
        dirtySource,
        readyByOperatorEvidence: result.readyByOperatorEvidence && !dirtySource,
      }),
    );
    process.exitCode = result.readyByOperatorEvidence && !dirtySource ? 0 : 1;
  } else if (!mode && process.argv.length === 2) console.log(JSON.stringify(report));
  else throw new Error("Invalid operations command.");
} catch {
  console.error("Operations verification unavailable or invalid; no readiness was established.");
  process.exitCode = 2;
}
