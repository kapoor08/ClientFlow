import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// No .test.ts suffix: a concurrent Vitest run cannot collect this probe, but
// the complete test compiler config must still include its test-only type error.
export async function verifyTestTypecheck() {
  const basename = `cf086_probe_${randomUUID().replaceAll("-", "")}.ts`;
  const fixture = join(root, "tests/unit", basename);
  writeFileSync(
    fixture,
    'export const cf086ExpectedNumber: number = "CF086_EXPECTED_TYPE_FAILURE";\n',
    { flag: "wx" },
  );
  try {
    const child = spawn(
      process.execPath,
      [
        join(root, "node_modules/typescript/bin/tsc"),
        "-p",
        "tsconfig.tests.json",
        "--noEmit",
        "--pretty",
        "false",
      ],
      { cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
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
    const errors = output
      .replaceAll("\\", "/")
      .split(/\r?\n/)
      .filter((line) => /error TS\d+:/.test(line));
    if (
      code !== 2 ||
      errors.length !== 1 ||
      !errors[0].includes(`tests/unit/${basename}`) ||
      !errors[0].includes("error TS2322:")
    )
      throw new Error(
        "Test typecheck negative probe failed: require exactly the owned test-file assignment error.",
      );
    console.log("Test-only type error rejected by tsconfig.tests.json (TS2322).");
  } finally {
    if (
      dirname(fixture) !== join(root, "tests/unit") ||
      !/^cf086_probe_[a-f0-9]{32}\.ts$/.test(basename)
    )
      throw new Error("Unexpected test typecheck cleanup path.");
    unlinkSync(fixture);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await verifyTestTypecheck();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
