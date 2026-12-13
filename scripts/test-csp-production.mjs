import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const requestedHosts = process.argv.slice(2);
const hosts = requestedHosts.length
  ? requestedHosts
  : [process.env.CSP_TEST_POSTHOG_HOST ?? "https://us.i.posthog.com"];
for (const host of hosts) {
  const env = {
    ...process.env,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
    NEXT_PUBLIC_POSTHOG_KEY: "phc_csp_fixture",
    NEXT_PUBLIC_POSTHOG_HOST: host,
    CSP_REPORT_ONLY: "0",
    NEXT_TELEMETRY_DISABLED: "1",
    // Startup validates syntax only; this fixture never exercises Redis APIs.
    UPSTASH_REDIS_REST_URL: "https://redis.example.invalid",
    UPSTASH_REDIS_REST_TOKEN: "csp-fixture-placeholder",
  };
  console.log(`Production CSP verification: ${host}`);
  // Build and start with identical public settings. No dev-server CSP bypass,
  // account setup, provider credentials or application database are required.
  for (const args of [
    ["node_modules/next/dist/bin/next", "build", "tests/fixtures/csp-app", "--turbopack"],
    ["node_modules/@playwright/test/cli.js", "test", "--config=playwright.csp.config.ts"],
  ]) {
    const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
