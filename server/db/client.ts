import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { safeQueryLogger } from "@/server/observability/diagnostics";
import { privilegedConnectionString } from "@/server/db/config";

const connectionString = privilegedConnectionString();

const sql = neon(connectionString);

export const db = drizzle(sql, {
  // Optional occurrence diagnostics only; never print SQL or parameters.
  logger: process.env.DRIZZLE_LOG_QUERIES === "1" ? safeQueryLogger : false,
});
