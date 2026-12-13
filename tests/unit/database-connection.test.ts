// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@neondatabase/serverless";
import { connectFixtureDatabase } from "../../scripts/database-tests/connection.mjs";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
describe("owned native database connection admission", () => {
  it("rejects an unowned target before connecting", async () => {
    const connect = vi.spyOn(Client.prototype, "connect");
    vi.stubEnv("CLIENTFLOW_DATABASE_TESTS", "0");
    await expect(connectFixtureDatabase()).rejects.toThrow("owned disposable database runner");
    expect(connect).not.toHaveBeenCalled();
  });
  it.each(["", "0", "-1", "65536", "12x"])(
    "rejects invalid sealed proxy port %s before connecting",
    async (port) => {
      const connect = vi.spyOn(Client.prototype, "connect");
      const name = `cf083_${"a".repeat(32)}`;
      const url = `postgresql://cf083:cf083-test-only@127.0.0.1:5432/${name}`;
      for (const [key, value] of Object.entries({
        CLIENTFLOW_DATABASE_TESTS: "1",
        CLIENTFLOW_DATABASE_TEST_NAME: name,
        DATABASE_URL: url,
        NEON_DATABASE_URL: url,
        CLIENTFLOW_DATABASE_HTTP_ENDPOINT: "http://127.0.0.1:5000/sql",
        CLIENTFLOW_DATABASE_WS_PROXY_PORT: port,
      }))
        vi.stubEnv(key, value);
      await expect(connectFixtureDatabase()).rejects.toThrow(
        "owned local database WebSocket proxy",
      );
      expect(connect).not.toHaveBeenCalled();
    },
  );
});
