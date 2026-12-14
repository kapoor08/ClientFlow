// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runVercelBuild } from "../../scripts/vercel-build.mjs";
import {
  isSupportedExpansion,
  validateReleasePlan,
  migrationCatalog,
  assertReleaseApproval,
} from "../../scripts/check-release-migrations.mjs";
const require = createRequire(import.meta.url),
  { load } = require("js-yaml");
afterEach(() => vi.unstubAllEnvs());
const first = { tag: "0000_initial", when: 1, hash: "a", sql: "CREATE TABLE old_data(id text);" };
const expansion = {
  tag: "0001_expand",
  when: 2,
  hash: "b",
  sql: "ALTER TABLE old_data ADD COLUMN optional_label text;",
};
const approval = {
  CI: "true",
  GITHUB_SHA: "a".repeat(40),
  MIGRATION_EXPECTED_SHA: "a".repeat(40),
  MIGRATION_BACKUP_REFERENCE: "backup-reviewed-001",
  MIGRATION_CANDIDATE_REFERENCE: "ready-build-001",
  MIGRATION_COMPATIBILITY_REVIEWED: "true",
  MIGRATION_RESTORE_VERIFIED: "true",
  DATABASE_URL: "postgres://test@localhost/db",
  NEON_DATABASE_URL: "postgres://test@localhost/db",
};
describe("CF-082 build/migration separation", () => {
  it.each(["production", "preview", "development"])(
    "builds only, without invoking a migration in %s",
    (environment) => {
      vi.stubEnv("VERCEL_ENV", environment);
      const run = vi.fn<NonNullable<Parameters<typeof runVercelBuild>[0]>>(() => ({ status: 0 }));
      runVercelBuild(run);
      expect(run).toHaveBeenCalledOnce();
      expect(run.mock.calls[0][1]).toEqual([expect.stringContaining("next"), "build", "--webpack"]);
      expect(JSON.parse(readFileSync("package.json", "utf8")).scripts.build).toBe(
        "next build --webpack",
      );
      expect(JSON.stringify(run.mock.calls)).not.toMatch(/drizzle|db:migrate|DATABASE_URL/);
    },
  );
  it.each([1, null])("propagates build failure %s without a migration/retry fallback", (status) => {
    const run = vi.fn<NonNullable<Parameters<typeof runVercelBuild>[0]>>(() => ({ status }));
    expect(() => runVercelBuild(run)).toThrow("No build-hook migration");
    expect(run).toHaveBeenCalledOnce();
  });
  it("gates mutation behind successful verification/build and uses only the canonical migrate command", () => {
    const workflow = load(readFileSync(".github/workflows/database-release.yml", "utf8"));
    expect(workflow.jobs.migrate.needs).toBe("verify");
    expect(workflow.jobs.migrate.environment).toBe("production-database-release");
    expect(workflow.concurrency).toMatchObject({
      group: "production-database-release",
      "cancel-in-progress": false,
    });
    const steps = workflow.jobs.migrate.steps
      .map((step: { run?: string }) => step.run)
      .filter(Boolean);
    expect(steps).toEqual([
      "npm install --global npm@11.13.0",
      "npm ci",
      "node scripts/check-release-migrations.mjs",
      "npm run db:migrate",
      "node scripts/check-release-migrations.mjs --expect-current",
    ]);
    expect(workflow.jobs.verify.env).not.toHaveProperty("NEON_DATABASE_URL");
    expect(JSON.stringify(workflow.jobs.verify)).not.toContain("PRODUCTION_MIGRATION_DATABASE_URL");
  });
  it("uses the validated resolver in both jobs and bounds workers without skipping unit suites", () => {
    const workflow = load(readFileSync(".github/workflows/database-release.yml", "utf8"));
    for (const job of [workflow.jobs.verify, workflow.jobs.migrate]) {
      const setup = job.steps.findIndex((step: { uses?: string }) =>
        step.uses?.startsWith("actions/setup-node@"),
      );
      const resolver = job.steps.findIndex(
        (step: { run?: string }) => step.run === "npm install --global npm@11.13.0",
      );
      const install = job.steps.findIndex((step: { run?: string }) => step.run === "npm ci");
      expect(job.steps[setup].with["node-version"]).toBe("24.17.0");
      expect(resolver).toBeGreaterThan(setup);
      expect(install).toBeGreaterThan(resolver);
    }
    expect(workflow.jobs.verify.steps).toContainEqual({ run: "npm test -- --maxWorkers=2" });
    expect(workflow.on).toEqual({
      workflow_dispatch: expect.objectContaining({ inputs: expect.any(Object) }),
    });
  });
});
describe("CF-082 narrow expansion lane", () => {
  it.each([
    'ALTER TABLE "public"."clients" ADD COLUMN "new_label" text;',
    "ALTER TABLE old_data ADD COLUMN IF NOT EXISTS optional_flag boolean NULL;",
    "ALTER TABLE old_data ADD COLUMN extra numeric(12, 2);",
    "-- comment\nALTER TABLE old_data ADD COLUMN next_date date; --> statement-breakpoint\nALTER TABLE old_data ADD COLUMN next_time timestamp with time zone;",
  ])("accepts supported nullable additions: %s", (sql) =>
    expect(isSupportedExpansion(sql)).toBe(true),
  );
  it.each([
    "DROP TABLE old_data;",
    "ALTER TABLE old_data DROP COLUMN name;",
    "ALTER TABLE old_data RENAME COLUMN name TO title;",
    "ALTER TABLE old_data ALTER COLUMN name TYPE integer;",
    "ALTER TABLE old_data ADD COLUMN required text NOT NULL;",
    "ALTER TABLE old_data ADD COLUMN owner text REFERENCES users(id);",
    "ALTER TABLE old_data ADD COLUMN code text UNIQUE;",
    "ALTER TABLE old_data ADD COLUMN value integer DEFAULT 1;",
    "CREATE UNIQUE INDEX CONCURRENTLY names ON old_data(name);",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS old_data_name_idx ON old_data(name);",
    "CREATE INDEX names ON old_data(name);",
    "UPDATE old_data SET name = 'new';",
    "ALTER TABLE old_data ADD COLUMN optional text; DELETE FROM old_data;",
    "CREATE FUNCTION change_data() RETURNS void AS $$ DROP TABLE old_data; $$ LANGUAGE sql;",
    "",
    "/* comment only */",
  ])("blocks contract/constraint/data rewrite or unsupported SQL: %s", (sql) =>
    expect(isSupportedExpansion(sql)).toBe(false),
  );
  it("verifies applied hash/timestamp prefix before returning the exact pending migration plan", () => {
    expect(validateReleasePlan([first, expansion], [{ hash: "a", created_at: 1 }])).toEqual({
      appliedCount: 1,
      pendingCount: 1,
      pending: [{ tag: "0001_expand", hash: "b" }],
    });
    expect(() =>
      validateReleasePlan([first, expansion], [{ hash: "changed", created_at: 1 }]),
    ).toThrow("prefix");
    expect(() => validateReleasePlan([first, expansion], [{ hash: "a", created_at: 99 }])).toThrow(
      "prefix",
    );
    expect(() => validateReleasePlan([first], [])).toThrow("bootstrap");
    expect(() =>
      validateReleasePlan(
        [first, { ...expansion, sql: "DROP TABLE old_data;" }],
        [{ hash: "a", created_at: 1 }],
      ),
    ).toThrow("expand-only");
  });
  it("reads and fingerprints the actual ordered repository journal without applying it", () => {
    const entries = migrationCatalog();
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((entry) => /^[a-f0-9]{64}$/.test(entry.hash))).toBe(true);
    expect(
      validateReleasePlan(
        entries,
        entries.map((entry) => ({ hash: entry.hash, created_at: entry.when })),
      ).pendingCount,
    ).toBe(0);
  });
  it("requires exact commit, backup/READY-candidate and compatibility/restore approval", () => {
    expect(() => assertReleaseApproval(approval)).not.toThrow();
    for (const key of [
      "CI",
      "MIGRATION_EXPECTED_SHA",
      "MIGRATION_BACKUP_REFERENCE",
      "MIGRATION_CANDIDATE_REFERENCE",
      "MIGRATION_COMPATIBILITY_REVIEWED",
      "MIGRATION_RESTORE_VERIFIED",
      "NEON_DATABASE_URL",
    ])
      expect(() => assertReleaseApproval({ ...approval, [key]: "" })).toThrow();
  });
});
