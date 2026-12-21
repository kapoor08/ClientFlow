// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import config from "../../vitest.database.config";
import { databaseTestPort, runDatabaseTests } from "../../scripts/database-tests/run.mjs";
import {
  startHttpGateway,
  readFixturePayload,
} from "../../scripts/database-tests/http-gateway.mjs";
import { fixtureHttpEndpoint } from "../../scripts/database-tests/target.mjs";
import { databaseMockViolations } from "../../scripts/database-tests/mock-policy.mjs";
const require = createRequire(import.meta.url);
const { load } = require("js-yaml");
describe("CF-084 database suite separation", () => {
  it("rejects unsupported timezone targets before creating a database fixture", async () => {
    await expect(
      runDatabaseTests(undefined, { transactions: true, timezone: "unknown" }),
    ).rejects.toThrow("supported local transaction timezone");
    await expect(runDatabaseTests(undefined, { timezone: "UTC" })).rejects.toThrow(
      "supported local transaction timezone",
    );
  });
  it("preserves UTF-8 parameters when network chunks split a multibyte character", async () => {
    const payload = { query: "select $1", params: ["é😀"] };
    const bytes = Buffer.from(JSON.stringify(payload), "utf8");
    const split = bytes.indexOf(Buffer.from("é")) + 1;
    const astralSplit = bytes.indexOf(Buffer.from("😀")) + 2;
    expect(
      await readFixturePayload([
        bytes.subarray(0, split),
        bytes.subarray(split, astralSplit),
        bytes.subarray(astralSplit),
      ]),
    ).toEqual(payload);
  });
  it("bounds actual request bytes before decoding or parsing", async () => {
    // Fewer than 8 MiB UTF-16 code units, but more than 8 MiB wire bytes.
    await expect(
      readFixturePayload([Buffer.from("é".repeat(4 * 1024 * 1024)), Buffer.from("é")]),
    ).rejects.toThrow("Fixture request too large");
  });
  const name = `cf083_${"a".repeat(32)}`;
  const url = `postgresql://cf083:cf083-test-only@127.0.0.1:5483/${name}`;
  const local = {
    CLIENTFLOW_DATABASE_TESTS: "1",
    CLIENTFLOW_DATABASE_TEST_NAME: name,
    DATABASE_URL: url,
    NEON_DATABASE_URL: url,
    CLIENTFLOW_DATABASE_HTTP_ENDPOINT: "http://127.0.0.1:5484/sql",
  };
  it("admits only the exact owned local target for the real transport preload", () => {
    expect(fixtureHttpEndpoint(local)).toBe(local.CLIENTFLOW_DATABASE_HTTP_ENDPOINT);
  });
  it.each([
    { CLIENTFLOW_DATABASE_TESTS: "0" },
    { CLIENTFLOW_DATABASE_TEST_NAME: "public" },
    { DATABASE_URL: "postgresql://production.invalid/app" },
    { NEON_DATABASE_URL: "postgresql://other.invalid/app" },
    { CLIENTFLOW_DATABASE_HTTP_ENDPOINT: "https://production.invalid/sql" },
    { CLIENTFLOW_DATABASE_HTTP_ENDPOINT: "http://user:secret@127.0.0.1/sql" },
  ])("rejects preload target override %j without exposing supplied values", (override) => {
    expect(() => fixtureHttpEndpoint({ ...local, ...override })).toThrow("owned disposable");
  });
  it("refuses to expose an HTTP gateway for a shared or remote database", async () => {
    await expect(startHttpGateway("postgresql://production.invalid/app")).rejects.toThrow(
      "owned disposable local database",
    );
  });
  it.each(["postgres", "cf083", "cf053_invalid", "cf053_" + "a".repeat(33)])(
    "rejects an unowned runtime login %s",
    async (runtimeRole) => {
      await expect(startHttpGateway(url, { runtimeRole })).rejects.toThrow(
        "generated owned RLS fixture role",
      );
    },
  );
  it("has no database/schema aliases or unit setup", () => {
    // Recovery cases own the global queue in the disposable database.
    expect(config.test?.maxWorkers).toBe(1);
    expect(config.resolve?.alias).toEqual([
      { find: "server-only", replacement: expect.stringContaining("server-only.ts") },
      { find: "@", replacement: expect.any(String) },
    ]);
    expect(config.test?.setupFiles).toEqual(["tests/database/setup.ts"]);
    expect(config.test?.include).toEqual(["tests/database/*.test.ts"]);
    for (const file of readdirSync("tests/database").filter((name) => name.endsWith(".ts"))) {
      const source = readFileSync(`tests/database/${file}`, "utf8");
      expect(databaseMockViolations(file, source)).toEqual([]);
      expect(source).not.toContain("transaction-harness");
    }
  });
  it("rejects database/domain replacements even in a reviewed boundary-fixture suite", () => {
    for (const file of ["application-adapter.test.ts", "admin-audit-feed.test.ts"]) {
      for (const target of [
        "@/server/db/client",
        "@/db/schema",
        "@/server/admin/audit-logs",
        "@/server/auth/session",
      ])
        expect(
          databaseMockViolations(file, `vi.mock(${JSON.stringify(target)}, () => ({}));`).length,
        ).toBe(file === "admin-audit-feed.test.ts" && target === "@/server/auth/session" ? 0 : 1);
    }
    expect(
      databaseMockViolations("admin-audit-feed.test.ts", 'vi.spyOn(db, "execute");'),
    ).toHaveLength(1);
    expect(
      databaseMockViolations("admin-audit-feed.test.ts", 'vi . mock("@/server/db/client");'),
    ).toHaveLength(1);
    expect(
      databaseMockViolations("admin-audit-feed.test.ts", "vi.mock(variable, () => ({}));"),
    ).toHaveLength(1);
    expect(
      databaseMockViolations("admin-audit-feed.test.ts", '// vi.mock("not executable")'),
    ).toEqual([]);
  });
  it("requires opt-in and cannot select a target from application credentials", () => {
    expect(() => databaseTestPort({ DATABASE_URL: "postgres://production.invalid/app" })).toThrow(
      "Opt in",
    );
    expect(
      databaseTestPort({
        CLIENTFLOW_DATABASE_TESTS: "1",
        CLIENTFLOW_DATABASE_TEST_PORT: "5483",
        DATABASE_URL: "postgres://production.invalid/app",
      }),
    ).toBe(5483);
    expect(() =>
      databaseTestPort({
        CLIENTFLOW_DATABASE_TESTS: "1",
        CLIENTFLOW_DATABASE_TEST_PORT: "5432/remote",
      }),
    ).toThrow();
  });
  it("rejects an HTTP request for any other database before connecting", async () => {
    const gateway = await startHttpGateway(
      `postgresql://cf083:cf083-test-only@127.0.0.1/cf083_${"a".repeat(32)}`,
    );
    try {
      const result = await fetch(gateway.endpoint, {
        method: "POST",
        headers: { "Neon-Connection-String": "postgresql://other.invalid/other" },
        body: JSON.stringify({ query: "select 1", params: [] }),
      });
      expect(result.status).toBe(403);
      expect(await result.json()).toEqual({ message: "Disposable database target required." });
    } finally {
      await gateway.close();
    }
  });
  it("runs real-client tests and their typecheck in CI without production secrets", () => {
    const job = load(readFileSync(".github/workflows/ci.yml", "utf8")).jobs["migration-smoke"];
    expect(job.steps).toContainEqual({
      name: "Typecheck real database tests",
      run: "npm run typecheck:transactions",
    });
    expect(job.steps).toContainEqual(
      expect.objectContaining({
        run: "node scripts/database-tests/run.mjs",
        env: { CLIENTFLOW_DATABASE_TESTS: "1", CLIENTFLOW_DATABASE_TEST_PORT: "5432" },
      }),
    );
    expect(JSON.stringify(job)).not.toContain("secrets.");
    expect(job.steps).toContainEqual(
      expect.objectContaining({
        run: "npm run test:integration:local",
        env: { CLIENTFLOW_DATABASE_TESTS: "1", CLIENTFLOW_DATABASE_TEST_PORT: "5432" },
      }),
    );
  });
});
