// Explicit, narrow mutation probes. Applied only by the dedicated Vite test
// configuration, in memory; production source files are never rewritten.
export const mutations = {
  "invoice-total": {
    source: "schemas/invoices.ts",
    test: "tests/unit/invoices.test.ts",
    name: "totals production line items in cents",
    from: "return Number(",
    to: "return 1 + Number(",
  },
  "api-key-hash": {
    source: "server/auth/api-key-auth.ts",
    test: "tests/unit/api-key-auth.test.ts",
    name: "binds the production SHA-256 digest",
    from: 'createHash("sha256")',
    to: 'createHash("sha512")',
  },
  "webhook-ack": {
    source: "app/api/billing/webhook/route.ts",
    test: "tests/unit/billing-webhook-route.test.ts",
    name: "does not acknowledge incomplete processing",
    from: "status: 503",
    to: "status: 200",
  },
};
