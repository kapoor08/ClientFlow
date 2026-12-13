import { runCriticalTests } from "../critical-tests/run.mjs";
// LHCI owns this process. Resolve its operation on teardown so the shared
// harness stops only its Next child and drops only its disposable database.
let finish;
const stopped = new Promise((resolve) => {
  finish = resolve;
});
const stop = () => finish();
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
try {
  await runCriticalTests({ suite: "quality", operation: () => stopped });
} catch {
  console.error(
    "Isolated production quality server failed. No successful measurement was established.",
  );
  process.exitCode = 1;
} finally {
  process.removeListener("SIGTERM", stop);
  process.removeListener("SIGINT", stop);
}
