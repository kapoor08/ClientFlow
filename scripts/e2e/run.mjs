import { runCriticalTests } from "../critical-tests/run.mjs";
import { assertE2EOptIn, e2eArguments } from "./options.mjs";
try {
  assertE2EOptIn();
  const args = e2eArguments(process.argv.slice(2));
  await runCriticalTests({ suite: "e2e", args });
} catch (error) {
  console.error(error instanceof Error ? error.message : "Disposable E2E runner failed.");
  process.exitCode = 1;
}
