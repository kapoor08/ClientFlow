import { defineConfig, devices } from "@playwright/test";

// Separate from the account-creating e2e setup: no database or live provider calls.
export default defineConfig({
  testDir: "./tests/browser",
  outputDir: "./test-results/csp-production",
  testMatch: "csp.spec.ts",
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://localhost:3125",
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
  webServer: {
    command: "node node_modules/next/dist/bin/next start tests/fixtures/csp-app --port 3125",
    url: "http://localhost:3125",
    reuseExistingServer: false,
    timeout: 60000,
    env: {
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
      NEXT_PUBLIC_POSTHOG_KEY: "phc_csp_fixture",
      NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com",
      CSP_REPORT_ONLY: "0",
      NEXT_TELEMETRY_DISABLED: "1",
      UPSTASH_REDIS_REST_URL: "https://redis.example.invalid",
      UPSTASH_REDIS_REST_TOKEN: "csp-fixture-placeholder",
    },
  },
});
