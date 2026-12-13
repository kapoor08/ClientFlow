import { defineConfig } from "vitest/config";
import transactions from "./vitest.transactions.config";
export default defineConfig({
  ...transactions,
  test: {
    ...transactions.test,
    include: ["tests/performance/*.test.ts"],
    testTimeout: 300000,
    hookTimeout: 180000,
    maxWorkers: 1,
  },
});
