import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mutations } from "./test-mutations.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export async function checkTestMutations() {
  for (const [name, probe] of Object.entries(mutations)) {
    if (!readFileSync(join(root, probe.source), "utf8").includes(probe.from))
      throw new Error(`Production mutation ${name} source anchor moved; review its target.`);
  }
  mkdirSync(join(root, "test-results"), { recursive: true });
  const directory = mkdtempSync(join(root, "test-results/cf085-mutations-"));
  async function run(name) {
    const outputFile = join(directory, `${name}.json`);
    const probe = mutations[name];
    const args = [
      join(root, "node_modules/vitest/vitest.mjs"),
      "run",
      "--config",
      probe ? "vitest.mutations.config.ts" : "vitest.config.ts",
      "--reporter=json",
      `--outputFile=${outputFile}`,
      ...(probe ? ["-t", probe.name] : Object.values(mutations).map((value) => value.test)),
    ];
    const child = spawn(process.execPath, args, {
      cwd: root,
      windowsHide: true,
      env: { ...process.env, CF085_MUTATION: probe ? name : "", CI: "true" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (data) => {
      output += data;
    });
    child.stderr.on("data", (data) => {
      output += data;
    });
    const code = await new Promise((ok, fail) => {
      child.once("error", fail);
      child.once("close", ok);
    });
    let report;
    try {
      report = JSON.parse(readFileSync(outputFile, "utf8"));
    } catch {
      throw new Error(`Mutation probe ${name} produced no test report.`);
    }
    const assertions = report.testResults.flatMap((result) => result.assertionResults || []);
    if (!probe) {
      if (code !== 0 || !report.success || !assertions.length)
        throw new Error("Unmodified production baseline failed.");
      console.log(`Production baseline: ${assertions.length} tests passed.`);
      return;
    }
    const failures = assertions.filter(
      (test) => test.status === "failed" && test.fullName.includes(probe.name),
    );
    if (code !== 1 || !output.includes(`CF085_MUTATION_APPLIED:${name}`) || !failures.length)
      throw new Error(`Production mutation ${name} was not caught by its behavioral assertion.`);
    console.log(
      `Production mutation ${name}: caught by ${failures.length} behavioral assertion(s).`,
    );
  }
  try {
    await run("baseline");
    for (const name of Object.keys(mutations)) await run(name);
  } finally {
    if (
      dirname(directory) !== join(root, "test-results") ||
      !/^cf085-mutations-/.test(directory.split(/[\\/]/).pop())
    )
      throw new Error("Unexpected mutation cleanup path.");
    rmSync(directory, { recursive: true, force: true });
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await checkTestMutations();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
