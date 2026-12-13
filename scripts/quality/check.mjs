import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateReports } from "./reports.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const [profile, input, flag, destination] = process.argv.slice(2);
const output =
  flag === "--output" && destination
    ? resolve(destination)
    : resolve(
        root,
        "test-results/quality",
        `${["mobile", "desktop"].includes(profile) ? profile : "invalid"}-policy.json`,
      );
try {
  if (!input || ![2, 4].includes(process.argv.length - 2) || (flag && flag !== "--output"))
    throw new Error("Select a profile and collected report directory.");
  const directory = resolve(input);
  const names = readdirSync(directory).filter((name) => /^lhr-.+\.json$/.test(name));
  if (names.length !== 15 || lstatSync(directory).isSymbolicLink())
    throw new Error("Incomplete report directory.");
  const reports = names.map((name) => {
    const file = resolve(directory, name),
      stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 20 * 1024 * 1024)
      throw new Error("Invalid report file.");
    return JSON.parse(readFileSync(file, "utf8"));
  });
  const result = evaluateReports(reports, profile);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
  console.log(
    `Quality policy (${profile}): ${result.runs} measurements; ${result.breaches.length} budget breaches.`,
  );
  process.exitCode = result.passed ? 0 : 1;
} catch {
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify({ passed: false, status: "unavailable" }) + "\n");
  console.error("Quality measurements unavailable or invalid; gate failed.");
  process.exitCode = 2;
}
