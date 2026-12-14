// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, join } from "node:path";
import { describe, it, expect } from "vitest";
import ts from "typescript";
const require = createRequire(import.meta.url);
const { load } = require("js-yaml");
describe("CF-086 complete test compiler gate", () => {
  it("includes every maintained test source without reducing strict compiler checks", () => {
    const input = ts.readConfigFile("tsconfig.tests.json", ts.sys.readFile);
    expect(input.error).toBeUndefined();
    const config = ts.parseJsonConfigFileContent(input.config, ts.sys, process.cwd());
    expect(config.errors).toEqual([]);
    expect(config.options.strict).toBe(true);
    expect(config.options.noEmit).toBe(true);
    expect(config.options.types).toEqual(
      expect.arrayContaining(["node", "vitest/globals", "@testing-library/jest-dom/vitest"]),
    );
    const included = new Set(config.fileNames.map((file) => resolve(file)));
    function sources(directory: string): string[] {
      return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        if (["node_modules", ".next", "coverage"].includes(entry.name)) return [];
        const file = join(directory, entry.name);
        return entry.isDirectory() ? sources(file) : /\.(?:ts|tsx|mts)$/.test(file) ? [file] : [];
      });
    }
    for (const file of sources("tests")) expect(included.has(resolve(file)), file).toBe(true);
    for (const file of readdirSync(".").filter(
      (name) =>
        (name.startsWith("vitest") || name.startsWith("playwright")) && name.endsWith(".config.ts"),
    ))
      expect(included.has(resolve(file)), file).toBe(true);
  });
  it("runs the passing compiler baseline and test-only negative probe before unit tests in CI", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts["typecheck:tests"]).toBe("tsc -p tsconfig.tests.json --noEmit");
    for (const workflow of ["ci.yml", "database-release.yml"]) {
      const steps = load(readFileSync(`.github/workflows/${workflow}`, "utf8")).jobs.verify.steps;
      const baseline = steps.findIndex(
        (step: { run?: string }) => step.run === "npm run typecheck:tests",
      );
      const probe = steps.findIndex(
        (step: { run?: string }) => step.run === "node scripts/check-test-typecheck.mjs",
      );
      const unit = steps.findIndex((step: { run?: string }) =>
        ["npm test", "npm test -- --maxWorkers=2", "npm run test:coverage"].includes(
          step.run ?? "",
        ),
      );
      expect(baseline).toBeGreaterThan(-1);
      expect(probe).toBeGreaterThan(baseline);
      expect(unit).toBeGreaterThan(probe);
      expect(steps[baseline]["continue-on-error"]).not.toBe(true);
      expect(steps[probe]["continue-on-error"]).not.toBe(true);
    }
  });
});
