// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { ownedDatabase, smokePort } from "../../scripts/migration-smoke/run.mjs";
const require = createRequire(import.meta.url);
const { load } = require("js-yaml");

describe("CF-083 isolated migration smoke boundaries", () => {
  it("requires explicit opt-in even when application database URLs are present", () => {
    expect(() => smokePort({ DATABASE_URL: "postgres://production.invalid/app" })).toThrow(
      "Opt in",
    );
    expect(smokePort({ CLIENTFLOW_MIGRATION_SMOKE: "1" })).toBe(5432);
    expect(
      smokePort({ CLIENTFLOW_MIGRATION_SMOKE: "1", CLIENTFLOW_MIGRATION_TEST_PORT: "5483" }),
    ).toBe(5483);
  });
  it.each(["0", "5432/remote", "65536", "NaN", "3.5"])("rejects invalid local port %s", (port) => {
    expect(() =>
      smokePort({ CLIENTFLOW_MIGRATION_SMOKE: "1", CLIENTFLOW_MIGRATION_TEST_PORT: port }),
    ).toThrow();
  });
  it.each(["postgres", "clientflow", "cf083_other", 'cf083_"; DROP DATABASE postgres;--'])(
    "refuses cleanup of unowned database %s",
    (name) => {
      expect(() => ownedDatabase(name)).toThrow("owned");
    },
  );
  it("only quotes a randomly named owned database", () => {
    const name = `cf083_${"a".repeat(32)}`;
    expect(ownedDatabase(name)).toBe(`"${name}"`);
  });
  it("runs the smoke job on pull requests against a healthy disposable PostgreSQL service without deployment secrets", () => {
    const workflow = load(readFileSync(".github/workflows/ci.yml", "utf8"));
    expect(workflow.on).toHaveProperty("pull_request");
    const job = workflow.jobs["migration-smoke"];
    expect(job.services.postgres.image).toBe("postgres:17");
    expect(job.services.postgres.options).toContain("pg_isready -U cf083");
    expect(
      job.steps.find(
        (step: { run?: string }) => step.run === "node scripts/migration-smoke/run.mjs",
      ),
    ).toMatchObject({
      run: "node scripts/migration-smoke/run.mjs",
      env: { CLIENTFLOW_MIGRATION_SMOKE: "1", CLIENTFLOW_MIGRATION_TEST_PORT: "5432" },
    });
    expect(JSON.stringify(job)).not.toContain("secrets.");
  });
});
