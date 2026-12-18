import { defineConfig } from "vitest/config";
import path from "node:path";

// Deliberately independent of unit/transaction configs and their DB fixtures.
// No .env loading, database aliases, schema aliases or shared unit setup.
export default defineConfig({
  test: {
    environment: "node",
    env: { STRIPE_PLAN_ENCRYPTION_KEY: "11".repeat(32) },
    include: ["tests/database/*.test.ts"],
    setupFiles: ["tests/database/setup.ts"],
    pool: "forks",
    maxWorkers: 1,
    testTimeout: 60000,
    hookTimeout: 60000,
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
