import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { clientBoundaries } from "./scripts/lint/client-boundaries.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: [
      "shared/contracts/**/*.ts",
      "core/clients/**/*.{ts,tsx}",
      "components/tables/ClientsTable.tsx",
      "components/clients/**/*.{ts,tsx}",
    ],
    plugins: { "clientflow-layers": { rules: { "client-contracts": clientBoundaries } } },
    rules: { "clientflow-layers/client-contracts": "error" },
  },
  {
    files: [
      "server/**/*.{ts,tsx}",
      "app/**/*.{ts,tsx}",
      "core/**/*.{ts,tsx}",
      "components/**/*.{ts,tsx}",
    ],
    ignores: ["server/observability/diagnostics.ts"],
    rules: { "no-console": "error" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    "**/.next/**",
    "desktop/dist/**",
    "desktop/dist-installer/**",
    "desktop/dist-development/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "coverage/**",
    ".lighthouseci/**",
    "test-results/**",
  ]),
  {
    // Correctness failures block every maintained source file. Exceptional
    // external-system synchronization is justified at the individual call site.
    // Config/tooling CJS files also receive this object; make the inherited
    // plugin definitions available outside Next's JS/TS-specific file globs.
    plugins: Object.assign({}, ...nextVitals.map((config) => config.plugins)),
    settings: Object.assign({}, ...nextVitals.map((config) => config.settings)),
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "react-hooks/set-state-in-effect": "error",
      "react-hooks/purity": "error",
      "react-hooks/static-components": "error",
      "react-hooks/refs": "error",
      "react-hooks/immutability": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "react-hooks/incompatible-library": "error",
      "react/display-name": "error",
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
  {
    files: [".lighthouserc.cjs"],
    // LHCI loads its documented CommonJS configuration through require().
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    // Legacy heterogeneous RHF field-array adapters. Keep their existing type
    // debt visible within the warning budget without relaxing application types.
    files: [
      "components/form/controlled/content/ControlledCardsWithInfo/index.tsx",
      "components/form/controlled/content/ControlledCards/index.tsx",
      "components/form/controlled/content/ControlledFAQs/index.tsx",
      "components/form/controlled/content/ControlledFooterLinkSections/index.tsx",
      "components/form/controlled/content/ControlledLinksWithType/index.tsx",
      "components/form/controlled/content/ControlledProcessSteps/index.tsx",
      "components/form/controlled/content/ControlledSimpleLinks/index.tsx",
      "components/form/controlled/content/ControlledTestimonials/index.tsx",
    ],
    rules: { "@typescript-eslint/no-explicit-any": "warn" },
  },
]);

export default eslintConfig;
