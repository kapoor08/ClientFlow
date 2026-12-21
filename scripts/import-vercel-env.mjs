import { readFileSync, statSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { parse } from "dotenv";

class ImportError extends Error {}

// Reads only the explicitly named file. Never loads the application's .env.
export function buildImportPlan(options, source) {
  if (!["preview", "production"].includes(options.environment))
    throw new ImportError("Choose --environment preview or production explicitly.");
  if (!["config", "secret"].includes(options.type))
    throw new ImportError("Choose --type config or secret explicitly.");
  if (options.environment === "preview" && options.branch !== "develop")
    throw new ImportError("Preview imports require --branch develop.");
  if (options.environment === "production" && options.branch)
    throw new ImportError("Production imports must not specify a branch.");
  const entries = Object.entries(parse(source));
  if (!entries.length) throw new ImportError("The file contains no dotenv assignments.");
  for (const [key, value] of entries) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key))
      throw new ImportError(
        "Variable names must contain only uppercase letters, digits and underscores.",
      );
    if (options.type === "secret" && key.startsWith("NEXT_PUBLIC_"))
      throw new ImportError(`${key} must be imported as Config.`);
    if (options.type === "secret" && !value)
      throw new ImportError(`${key} is empty; omit unused secrets from the file.`);
    if (key === "INNGEST_ENV" && value === "develop" && options.environment === "production")
      throw new ImportError("INNGEST_ENV=develop must not be imported into Production.");
    if (value.includes("\0"))
      throw new ImportError(`${key} contains an unsupported null character.`);
  }
  return entries.map(([key, value]) => ({
    key,
    value,
    args: [
      "env",
      "add",
      key,
      "--environment",
      options.environment,
      ...(options.branch ? ["--git-branch", options.branch] : []),
      "--type",
      options.type,
      "--yes",
    ],
  }));
}

export function executeImport(plan, cliEntry, run = spawnSync, log = console.log) {
  let completed = 0;
  for (const entry of plan) {
    // No shell, no values in command arguments, and no provider output echoed.
    const result = run(process.execPath, [cliEntry, ...entry.args], {
      input: entry.value,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 120_000,
      windowsHide: true,
    });
    if (result.error || result.status !== 0)
      throw new ImportError(
        `Import stopped at ${entry.key}; ${completed} earlier variables were saved. Check CLI login, version, project link and existing entries. No rollback was attempted.`,
      );
    completed++;
    log(`Added ${entry.key}`);
  }
}

export function findCliEntry({ locations } = {}) {
  const require = createRequire(import.meta.url);
  const searchLocations = locations ?? [
    process.cwd(),
    ...(process.env.PATH ?? "").split(delimiter),
    ...(process.env.APPDATA ? [join(process.env.APPDATA, "npm")] : []),
  ];
  for (const location of searchLocations) {
    if (!location) continue;
    try {
      // CLI packages can expose only `bin`, with no importable `main`.
      // Vercel 69 uses dist/vc.js; resolve its declared executable instead.
      const manifestPath = require.resolve("vercel/package.json", { paths: [location] });
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.vercel;
      if (manifest.name !== "vercel" || typeof bin !== "string") continue;
      const entry = resolve(dirname(manifestPath), bin);
      if (statSync(entry).isFile()) return entry;
    } catch {
      // Try the next local/global npm installation location.
    }
  }
  throw new ImportError(
    "Could not locate Vercel's executable in local/global npm installations. Check the installation with vercel --version.",
  );
}

function main() {
  const { values } = parseArgs({
    options: {
      file: { type: "string" },
      environment: { type: "string" },
      branch: { type: "string" },
      type: { type: "string" },
      apply: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    console.log(
      "node scripts/import-vercel-env.mjs --file FILE --environment preview --branch develop --type secret|config [--apply]",
    );
    console.log(
      "For Production use --environment production and omit --branch. Dry run by default; values are never printed. Existing variables are not force-overwritten.",
    );
    return;
  }
  if (!values.file) throw new ImportError("Supply --file explicitly.");
  let source;
  try {
    source = readFileSync(resolve(values.file), "utf8");
  } catch {
    throw new ImportError("Could not read the requested dotenv file.");
  }
  const plan = buildImportPlan(values, source);
  const projectFile = resolve(".vercel/project.json");
  let project;
  try {
    project = JSON.parse(readFileSync(projectFile, "utf8"));
    if (!project.projectId || !project.orgId) throw new Error();
  } catch {
    throw new ImportError(
      "Run vercel link to link this directory to the existing ClientFlow project first.",
    );
  }
  console.log(`Project: ${project.projectId}; team: ${project.orgId}`);
  console.log(
    `Target: ${values.environment}${values.branch ? ` / ${values.branch}` : ""}; type: ${values.type}`,
  );
  for (const entry of plan)
    console.log(`  ${entry.key}${entry.value === "" ? " (empty override)" : ""}`);
  if (!values.apply) {
    console.log("Dry run only. Review this list and rerun with --apply to upload.");
    return;
  }
  executeImport(plan, findCliEntry());
  console.log("Import complete. Review Vercel's variable scopes before redeploying.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    // Avoid exposing filesystem/CLI errors that might contain secret material.
    console.error(
      error instanceof ImportError
        ? error.message
        : "Import failed; check arguments with --help and CLI availability. No success was confirmed for the current variable.",
    );
    process.exitCode = 1;
  }
}
