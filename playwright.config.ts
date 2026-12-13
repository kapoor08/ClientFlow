import { defineConfig, devices } from "@playwright/test";
import { e2eEnvironment } from "./tests/e2e/environment";
const fixture = e2eEnvironment();

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results/e2e",
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: "list",
  timeout: 240000,
  expect: { timeout: 90000 },
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL: fixture.baseURL,
    trace: "off",
    screenshot: "off",
    video: "off",
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined },
  },
  projects: [
    {
      name: "public",
      testMatch: ["**/auth.spec.ts", "**/a11y-public.spec.ts"],
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "authenticated",
      testMatch: [
        "**/projects.spec.ts",
        "**/tasks.spec.ts",
        "**/invoices.spec.ts",
        "**/clients.spec.ts",
        "**/settings.spec.ts",
        "**/org-security.spec.ts",
        "**/a11y-protected.spec.ts",
        "**/setup-safety.spec.ts",
      ],
      use: { ...devices["Desktop Chrome"], storageState: fixture.statePath },
    },
  ],
  // The owning runner starts and verifies its app; never reuse a working server.
});
