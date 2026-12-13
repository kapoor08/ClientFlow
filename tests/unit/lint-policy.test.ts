// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ESLint } from "eslint";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evaluateLint } from "../../scripts/lint/policy.mjs";

const root = process.cwd();
const eslint = new ESLint({ cwd: root });
const empty = { version: 1, entries: [] };
const warning = { ruleId: "@typescript-eslint/no-unused-vars", severity: 1 };
const result = (file = "components/example.tsx", messages = [warning]) => ({
  filePath: resolve(file),
  messages,
});
const budget = {
  version: 1,
  entries: [
    { file: "components/example.tsx", rule: warning.ruleId, count: 1, reason: "Existing debt" },
  ],
};

describe("CF-091 blocking lint and bounded warning debt", () => {
  it("blocks errors independently of the warning budget", () => {
    expect(evaluateLint([result(undefined, [])], empty, root).passed).toBe(true);
    expect(
      evaluateLint(
        [result(undefined, [{ ruleId: "react-hooks/rules-of-hooks", severity: 2 }])],
        empty,
        root,
      ),
    ).toMatchObject({ passed: false, errors: 1 });
  });
  it("allows only the registered warning count in the registered file/rule bucket", () => {
    expect(evaluateLint([result()], budget, root).passed).toBe(true);
    expect(evaluateLint([result("components/other.tsx")], budget, root).passed).toBe(false);
    expect(evaluateLint([result(undefined, [warning, warning])], budget, root).passed).toBe(false);
    expect(
      evaluateLint([result(undefined, [{ ...warning, ruleId: "different-rule" }])], budget, root)
        .passed,
    ).toBe(false);
  });
  it("requires the budget to shrink when warnings disappear", () => {
    expect(evaluateLint([result(undefined, [])], budget, root).violations).toEqual([
      { scope: "components/example.tsx:@typescript-eslint/no-unused-vars", allowed: 1, found: 0 },
    ]);
  });
  it("rejects empty scans, invalid/duplicate budgets, escapes and hook warning allowances", () => {
    expect(() => evaluateLint([], empty, root)).toThrow();
    for (const entry of [
      { ...budget.entries[0], count: 0 },
      { ...budget.entries[0], file: "../outside.tsx" },
      { ...budget.entries[0], rule: "react-hooks/rules-of-hooks" },
      { ...budget.entries[0], reason: "" },
    ]) {
      expect(() => evaluateLint([result()], { version: 1, entries: [entry] }, root)).toThrow();
    }
    expect(() =>
      evaluateLint(
        [result()],
        { version: 1, entries: [...budget.entries, ...budget.entries] },
        root,
      ),
    ).toThrow();
    expect(() =>
      evaluateLint([{ filePath: resolve("../outside.tsx"), messages: [] }], empty, root),
    ).toThrow();
  });
  it("enforces errors for correctness rules in app, hooks, tests and legacy adapters", async () => {
    for (const file of [
      "app/page.tsx",
      "hooks/use-example.ts",
      "tests/unit/example.test.tsx",
      "components/form/controlled/content/ControlledCards/index.tsx",
    ]) {
      const config = await eslint.calculateConfigForFile(file);
      for (const rule of [
        "rules-of-hooks",
        "exhaustive-deps",
        "immutability",
        "refs",
        "purity",
        "static-components",
        "set-state-in-effect",
        "incompatible-library",
      ])
        expect(config.rules[`react-hooks/${rule}`][0]).toBe(2);
    }
    const app = await eslint.calculateConfigForFile("components/example.tsx");
    const adapter = await eslint.calculateConfigForFile(
      "components/form/controlled/content/ControlledCards/index.tsx",
    );
    expect(app.rules["@typescript-eslint/no-explicit-any"][0]).toBe(2);
    expect(adapter.rules["@typescript-eslint/no-explicit-any"][0]).toBe(1);
  }, 60000);
  it("rejects a real conditional hook even in a legacy type adapter", async () => {
    const [report] = await eslint.lintText(
      'import { useState } from "react"; export function Invalid({ enabled }: { enabled: boolean }) { if (enabled) { const [value] = useState(0); return <p>{value}</p>; } return null; }',
      { filePath: "components/form/controlled/content/ControlledCards/index.tsx" },
    );
    expect(report.fatalErrorCount).toBe(0);
    expect(report.messages).toEqual([
      expect.objectContaining({ ruleId: "react-hooks/rules-of-hooks", severity: 2 }),
    ]);
    expect(evaluateLint([report], empty, root).passed).toBe(false);
  }, 60000);
  it("rejects unused suppression comments and keeps maintained fixture sources in scope", async () => {
    const [report] = await eslint.lintText(
      "// eslint-disable-next-line react-hooks/rules-of-hooks -- synthetic unused exception\nexport const value = 1;",
      { filePath: "components/cf091-probe.tsx" },
    );
    expect(report.messages).toEqual([
      expect.objectContaining({
        severity: 2,
        message: expect.stringContaining("Unused eslint-disable"),
      }),
    ]);
    expect(await eslint.isPathIgnored("tests/fixtures/csp-app/.next/server/generated.js")).toBe(
      true,
    );
    expect(await eslint.isPathIgnored("desktop/dist/desktop/main.js")).toBe(true);
    expect(await eslint.isPathIgnored("tests/fixtures/csp-app/app/page.tsx")).toBe(false);
  }, 60000);
  it("connects both production lint and the negative proof to CI", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts.lint).toBe("node scripts/lint/run.mjs");
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    expect(ci).toContain("run: npm run lint\n");
    expect(ci).toContain("run: npm run lint:prove");
    const register = JSON.parse(readFileSync("scripts/lint/warning-budget.json", "utf8"));
    expect(
      register.entries.every((entry: { rule: string }) => !entry.rule.startsWith("react-hooks/")),
    ).toBe(true);
  });
});
