import { defineConfig, devices } from "@playwright/test";
if (
  process.env.CLIENTFLOW_CRITICAL_TESTS !== "1" ||
  !/^cf087-app-[A-Za-z0-9_-]+$/.test(process.env.CLIENTFLOW_CRITICAL_APP_NAME || "") ||
  !/^[a-f0-9-]{36}$/.test(process.env.CLIENTFLOW_CRITICAL_IDENTITY || "")
)
  throw new Error("Use the disposable critical-test runner, not an arbitrary base URL.");
export default defineConfig({
  testDir: "tests/critical",
  outputDir: "test-results/critical-browser",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: true,
  reporter: "list",
  timeout: 240000,
  expect: { timeout: 90000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:3187",
    trace: "off",
    screenshot: "off",
    video: "off",
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined },
  },
});
