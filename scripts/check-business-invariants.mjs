import "dotenv/config";
import { neon } from "@neondatabase/serverless";
import { readFile } from "node:fs/promises";

// Read-only target-database preflight. Do not log provider errors or credentials.
const url = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("Business invariant preflight requires a database URL.");
  process.exitCode = 2;
} else {
  try {
    const query = await readFile(
      new URL("./sql/business-invariants-preflight.sql", import.meta.url),
      "utf8",
    );
    const client = neon(url);
    const result = await client.transaction(
      [
        client.query("select set_config('search_path', 'public', true)"),
        client.query("select set_config('statement_timeout', '60000', true)"),
        client.query(query),
      ],
      { readOnly: true },
    );
    console.log(JSON.stringify({ findings: result[2] }, null, 2));
    if (result[2].length) process.exitCode = 1;
  } catch {
    console.error(
      "Business invariant preflight could not complete; check database access/configuration.",
    );
    process.exitCode = 2;
  }
}
