// Child-only transport routing for an owned local DB. This file is not imported
// by production application code and never replaces SQL/auth/policy results.
const database = process.env.NEON_DATABASE_URL;
const endpoint = new URL(
  process.env.CLIENTFLOW_DATABASE_HTTP_ENDPOINT || "https://invalid.invalid",
);
const target = new URL(database || "https://invalid.invalid");
if (
  process.env.CLIENTFLOW_CRITICAL_TESTS !== "1" ||
  !["postgres:", "postgresql:"].includes(target.protocol) ||
  target.hostname !== "localhost" ||
  !/^\/cf083_[a-f0-9]{32}$/.test(target.pathname) ||
  target.username !== "cf083" ||
  target.password !== "cf083-test-only" ||
  endpoint.protocol !== "http:" ||
  endpoint.hostname !== "127.0.0.1" ||
  endpoint.pathname !== "/sql"
)
  throw new Error("Critical-test transport requires an owned local database.");
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const headers = new Headers(
    init?.headers || (input instanceof Request ? input.headers : undefined),
  );
  if (headers.get("Neon-Connection-String") === database) {
    headers.set("Neon-Connection-String", database.replace("@localhost:", "@127.0.0.1:"));
    return nativeFetch(endpoint, { ...init, headers });
  }
  if (headers.has("Neon-Connection-String"))
    throw new Error("Critical-test transport refused a different database target.");
  return nativeFetch(input, init);
};
