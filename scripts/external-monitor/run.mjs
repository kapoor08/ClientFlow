import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectMonitor, monitorConfiguration, monitorExitCode } from "./probe.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = resolve(root, "test-results/external-monitor/report.json");
mkdirSync(dirname(output), { recursive: true });
rmSync(output, { force: true });
try {
  if (process.argv.length !== 2)
    throw new Error("Monitor takes no target or authentication arguments.");
  const result = await collectMonitor(monitorConfiguration(process.env));
  writeFileSync(output, JSON.stringify(result, null, 2) + "\n");
  console.log(
    `Independent monitor: application=${result.applicationState}; fallback=${result.fallbackReachable ? "reachable" : "unavailable"}; attention=${result.requiresAttention}.`,
  );
  process.exitCode = monitorExitCode(result);
} catch {
  writeFileSync(
    output,
    JSON.stringify({
      requiresAttention: true,
      status: "unavailable",
      notificationDeliveryVerified: false,
    }) + "\n",
  );
  console.error(
    "Independent monitoring configuration or execution unavailable; no healthy result was established.",
  );
  process.exitCode = 2;
}
