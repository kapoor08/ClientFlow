import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  test: {
    allowOnly: false,
    retry: 0,
    environment: "node",
    include: ["tests/operations/*.test.ts"],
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
