// Budgets apply to these production files individually, never to test counts.
export const criticalFiles = [
  "server/api/idempotency-fingerprint.ts",
  "server/api/v1-with-idempotency.ts",
  "server/auth/module-action.ts",
  "config/role-permissions.ts",
  "server/outbox/worker.ts",
  "server/invoices/read-access.ts",
  "server/files/access.ts",
];
export const metrics = /** @type {const} */ (["statements", "branches", "functions", "lines"]);
export const minimum = { statements: 90, branches: 80, functions: 90, lines: 90 };
export const thresholds = Object.fromEntries(criticalFiles.map((file) => [file, { ...minimum }]));
export const sourceGlobs = [
  "app/**/*.{ts,tsx}",
  "components/**/*.{ts,tsx}",
  "config/**/*.ts",
  "core/**/*.{ts,tsx}",
  "hooks/**/*.{ts,tsx}",
  "lib/**/*.{ts,tsx}",
  "providers/**/*.{ts,tsx}",
  "schemas/**/*.ts",
  "server/**/*.ts",
  "utils/**/*.{ts,tsx}",
  "db/**/*.ts",
  "desktop/**/*.ts",
  "shared/**/*.{ts,mjs}",
  "emails/**/*.{ts,tsx}",
  "constants/**/*.ts",
  "data/**/*.ts",
  "middleware.ts",
  "instrumentation.ts",
];
export function isProductionSource(file) {
  return (
    (/^(app|components|config|core|hooks|lib|providers|schemas|server|utils|db|desktop|shared|emails|constants|data)\/.+\.(ts|tsx|mjs)$/.test(
      file,
    ) ||
      ["middleware.ts", "instrumentation.ts"].includes(file)) &&
    !file.endsWith(".d.ts")
  );
}
