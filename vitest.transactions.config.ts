import { defineConfig } from "vitest/config";
import { loadEnvConfig } from "@next/env";
import path from "node:path";
// The owned local runner supplies every target variable and must never load app secrets.
if (process.env.CLIENTFLOW_TRANSACTION_TEST_LOCAL !== "1")
  loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
export default defineConfig({
  test: {
    environment: "node",
    env: { STRIPE_PLAN_ENCRYPTION_KEY: "11".repeat(32) },
    include: ["tests/integration/*.test.ts"],
    pool: "forks",
    // Every file owns a distinct schema; global-queue database tests remain serial.
    maxWorkers: 2,
    testTimeout: 60000,
    hookTimeout: 120000,
  },
  resolve: {
    alias: [
      {
        find: "server-only",
        replacement: path.resolve(__dirname, "tests/__mocks__/server-only.ts"),
      },
      { find: "@", replacement: path.resolve(__dirname, ".") },
    ],
  },
});
