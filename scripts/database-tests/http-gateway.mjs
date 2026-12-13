// Test-only transport bridge. PostgreSQL executes all original SQL/parameters;
// this does not mock query results, Drizzle, schema definitions or transactions.
import { createServer } from "node:http";
import { Pool } from "@neondatabase/serverless";

/** Decode UTF-8 once, after joining bounded network chunks. */
export async function readFixturePayload(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > 8 * 1024 * 1024) throw new Error("Fixture request too large.");
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** @param {string} connectionString @param {{runtimeRole?: string}} [options] */
export async function startHttpGateway(connectionString, options = {}) {
  const target = new URL(connectionString);
  if (
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    target.hostname !== "127.0.0.1" ||
    target.username !== "cf083" ||
    target.password !== "cf083-test-only" ||
    !/^\/cf083_[a-f0-9]{32}$/.test(target.pathname)
  )
    throw new Error("HTTP fixture gateway requires an owned disposable local database.");
  if (options.runtimeRole !== undefined) {
    if (!/^cf053_[a-f0-9]{32}$/.test(options.runtimeRole))
      throw new Error("A generated owned RLS fixture role is required.");
    target.username = options.runtimeRole;
    target.password = "cf053-test-only";
    connectionString = target.href;
  }
  const pool = new Pool({
    connectionString,
    max: 16,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000,
  });
  let poolFailure = false;
  const metrics = { requests: 0, connections: 0 };
  pool.on("connect", () => {
    metrics.connections++;
  });
  pool.on("error", () => {
    poolFailure = true;
  });
  const server = createServer(async (request, response) => {
    const reply = (status, body) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (
      request.method !== "POST" ||
      request.url !== "/sql" ||
      request.headers["neon-connection-string"] !== connectionString
    ) {
      reply(403, { message: "Disposable database target required." });
      return;
    }
    let client;
    let batch = false;
    let status = 200;
    let responseBody;
    try {
      metrics.requests++;
      const payload = await readFixturePayload(request);
      batch = Array.isArray(payload.queries);
      const queries = batch ? payload.queries : [payload];
      if (
        !queries.length ||
        queries.some((query) => typeof query.query !== "string" || !Array.isArray(query.params))
      )
        throw new Error("Invalid fixture SQL request.");
      if (poolFailure) throw new Error("Fixture pool unavailable.");
      client = await pool.connect();
      if (batch) {
        const isolation = request.headers["neon-batch-isolation-level"] || "ReadCommitted";
        const levels = {
          ReadCommitted: "READ COMMITTED",
          RepeatableRead: "REPEATABLE READ",
          Serializable: "SERIALIZABLE",
          ReadUncommitted: "READ UNCOMMITTED",
        };
        if (!levels[isolation]) throw new Error("Unsupported fixture isolation level.");
        const readOnly = request.headers["neon-batch-read-only"] === "true";
        const deferrable = request.headers["neon-batch-deferrable"] === "true";
        await client.query(
          `BEGIN ISOLATION LEVEL ${levels[isolation]} ${readOnly ? "READ ONLY" : "READ WRITE"} ${deferrable ? "DEFERRABLE" : "NOT DEFERRABLE"}`,
        );
      }
      const results = [];
      for (const query of queries) {
        const result = await client.query({
          text: query.query,
          values: query.params,
          rowMode: "array",
          types: { getTypeParser: () => (value) => value },
        });
        if (Array.isArray(result)) throw new Error("Use one SQL statement per fixture query.");
        results.push({
          fields: result.fields,
          rows: result.rows,
          rowCount: result.rowCount,
          command: result.command,
          rowAsArray: true,
        });
      }
      if (batch) await client.query("COMMIT");
      responseBody = batch ? { results } : results[0];
    } catch (error) {
      if (client && batch) {
        try {
          await client.query("ROLLBACK");
        } catch {
          /* disconnected */
        }
      }
      // Provider-shaped PostgreSQL errors let the actual Neon HTTP driver and
      // application's error handling run. SQL and parameters are never logged.
      const details = { message: error.code ? error.message : "Fixture database request failed." };
      for (const key of [
        "severity",
        "code",
        "detail",
        "hint",
        "position",
        "schema",
        "table",
        "column",
        "constraint",
        "routine",
      ])
        if (error[key] !== undefined) details[key] = error[key];
      status = 400;
      responseBody = details;
    } finally {
      if (client) {
        // Match independent HTTP sessions: no role, search_path, timezone,
        // temp table, prepared statement or advisory-lock state may cross requests.
        try {
          await client.query("DISCARD ALL");
          client.release();
        } catch {
          client.release(true);
        }
      }
    }
    reply(status, responseBody);
  });
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", ok);
  });
  return {
    connectionString,
    endpoint: `http://127.0.0.1:${server.address().port}/sql`,
    stats: () => ({ ...metrics }),
    close: async () => {
      server.closeAllConnections();
      await new Promise((ok) => server.close(ok));
      await pool.end();
    },
  };
}
