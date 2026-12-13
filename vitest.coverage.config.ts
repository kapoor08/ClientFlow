import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";
import { sourceGlobs, thresholds } from "./scripts/coverage/policy.mjs";

export default mergeConfig(
  base,
  defineConfig({
    test: {
      // Native Git/CLI tests need an IO budget with instrumentation enabled.
      testTimeout: 30000,
      maxWorkers: 2,
      coverage: {
        provider: "v8",
        enabled: true,
        include: sourceGlobs,
        exclude: ["**/*.d.ts"],
        reportsDirectory: "coverage/unit",
        reporter: ["text-summary", "json-summary", "json", "html-spa", "lcovonly"],
        reportOnFailure: true,
        thresholds,
      },
    },
  }),
);
