import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateAudit } from "./audit-policy.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export function checkAudit(
  path,
  output = resolve(root, "test-results/dependency-security/policy-report.json"),
  triage = resolve(root, "security/dependency-triage.json"),
  exceptions = resolve(root, "security/dependency-exceptions.json"),
) {
  const read = (file) => JSON.parse(readFileSync(file, "utf8"));
  const result = evaluateAudit(
    read(path),
    read(resolve(root, "package-lock.json")),
    read(triage),
    read(exceptions),
  );
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
  console.log(
    `Dependency policy: ${result.findings.length} affected packages; ${result.blocked} blocked; ${result.findings.filter((row) => row.status === "excepted").length} time-limited exceptions.`,
  );
  return result;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length < 3 || process.argv.length % 2 !== 1)
      throw new Error("Invalid audit arguments.");
    const options = new Map();
    for (let index = 3; index < process.argv.length; index += 2) {
      const flag = process.argv[index];
      if (!["--output", "--triage", "--exceptions"].includes(flag) || options.has(flag))
        throw new Error("Invalid audit option.");
      options.set(flag, resolve(process.argv[index + 1]));
    }
    process.exitCode = checkAudit(
      resolve(process.argv[2]),
      options.get("--output"),
      options.get("--triage"),
      options.get("--exceptions"),
    ).blocked
      ? 1
      : 0;
  } catch {
    console.error(
      "Dependency audit policy could not establish a valid result; review registry, report and exception configuration.",
    );
    process.exitCode = 2;
  }
}
