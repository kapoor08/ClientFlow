import { writeFileSync, appendFileSync, existsSync, unlinkSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
try {
  if (process.env.CI !== "true" || !process.env.RUNNER_TEMP) throw new Error();
  const file = join(resolve(process.env.RUNNER_TEMP), "clientflow-notary-key.p8");
  if (dirname(file) !== resolve(process.env.RUNNER_TEMP)) throw new Error();
  if (process.argv[2] === "clean") {
    if (existsSync(file)) unlinkSync(file);
  } else {
    const content = Buffer.from(process.env.APPLE_API_KEY_BASE64 || "", "base64");
    if (!content.toString("utf8").includes("BEGIN PRIVATE KEY") || !process.env.GITHUB_ENV)
      throw new Error();
    writeFileSync(file, content, { mode: 0o600, flag: "wx" });
    appendFileSync(process.env.GITHUB_ENV, `APPLE_API_KEY=${file}\n`);
  }
} catch {
  console.error("Unable to prepare/clean signing key on this runner.");
  process.exitCode = 1;
}
