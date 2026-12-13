/**
 * Exact owned target admission shared by Vitest setup and the fork preload.
 * @param {Record<string, string | undefined>} [env]
 */
export function fixtureHttpEndpoint(env = process.env) {
  try {
    const name = env.CLIENTFLOW_DATABASE_TEST_NAME;
    const target = new URL(env.DATABASE_URL || "https://invalid.invalid");
    const endpoint = new URL(env.CLIENTFLOW_DATABASE_HTTP_ENDPOINT || "https://invalid.invalid");
    if (
      env.CLIENTFLOW_DATABASE_TESTS !== "1" ||
      !/^cf083_[a-f0-9]{32}$/.test(name || "") ||
      !["postgres:", "postgresql:"].includes(target.protocol) ||
      target.hostname !== "127.0.0.1" ||
      target.username !== "cf083" ||
      target.password !== "cf083-test-only" ||
      target.pathname !== `/${name}` ||
      target.href !== env.NEON_DATABASE_URL ||
      endpoint.protocol !== "http:" ||
      endpoint.hostname !== "127.0.0.1" ||
      endpoint.pathname !== "/sql" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    )
      throw new Error();
    return endpoint.href;
  } catch {
    throw new Error("Run database tests through the owned disposable database runner.");
  }
}
