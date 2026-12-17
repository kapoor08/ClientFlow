import { neon } from "@neondatabase/serverless";
import { parseArgs } from "node:util";
import {
  encryptLegacyStripePlanRow,
  stripePlanEncryptionKey,
} from "../lib/billing/stripe-plan-crypto.mjs";

// Explicit operator environment only; never auto-load the application's .env.
async function main() {
  const { values } = parseArgs({
    options: {
      "database-host": { type: "string" },
      "database-name": { type: "string" },
      apply: { type: "boolean", default: false },
    },
  });
  const connection = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;
  const target = new URL(connection);
  if (
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    target.host !== values["database-host"] ||
    decodeURIComponent(target.pathname.slice(1)) !== values["database-name"]
  )
    throw new Error("target");
  stripePlanEncryptionKey();
  const sql = neon(connection);
  const rows =
    await sql`select id, stripe_product_id, stripe_monthly_price_id, stripe_yearly_price_id from plans order by id`;
  // Validate the entire catalog before making any changes, including already-encrypted rows.
  const changes = rows
    .map((row) => ({ row, encrypted: encryptLegacyStripePlanRow(row) }))
    .filter(({ row, encrypted }) =>
      Object.entries(encrypted).some(([field, value]) => row[field] !== value),
    );
  console.log(
    JSON.stringify({
      host: target.host,
      database: values["database-name"],
      plans: rows.length,
      needsEncryption: changes.length,
      apply: values.apply,
    }),
  );
  if (!values.apply) return;
  let converted = 0;
  for (const { row, encrypted } of changes) {
    // Compare-and-swap: never replace a mapping edited since the catalog was read.
    const result = await sql`update plans set
      stripe_product_id=${encrypted.stripe_product_id},
      stripe_monthly_price_id=${encrypted.stripe_monthly_price_id},
      stripe_yearly_price_id=${encrypted.stripe_yearly_price_id}, updated_at=now()
      where id=${row.id}
        and stripe_product_id is not distinct from ${row.stripe_product_id}
        and stripe_monthly_price_id is not distinct from ${row.stripe_monthly_price_id}
        and stripe_yearly_price_id is not distinct from ${row.stripe_yearly_price_id}
      returning id`;
    if (result.length !== 1) throw new Error("concurrent edit");
    converted++;
    console.log(JSON.stringify({ converted }));
  }
  console.log("Plan ID conversion complete. Keep the encryption key backed up.");
}
main().catch(() => {
  console.error(
    "Conversion stopped. Check the explicit host/database, database access and STRIPE_PLAN_ENCRYPTION_KEY. Earlier conversions may have completed; rerunning with the same key is safe. No credentials or identifiers were printed.",
  );
  process.exitCode = 1;
});
