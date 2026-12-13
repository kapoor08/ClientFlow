// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
import * as schema from "@/db/schema";
import { BUSINESS_INVARIANTS } from "@/db/business-invariants";
import { TASK_STATUS_VALUES, TASK_PRIORITY_VALUES } from "@/constants/task";
import { PROJECT_STATUS_VALUES } from "@/constants/project";
import { createTaskColumnSchema } from "@/schemas/api-misc";
import { taskColumnUpdateRequestSchema } from "@/schemas/http-requests";
import { createTaskCommandSchema } from "@/schemas/creation-commands";

const migration = readFileSync("drizzle/0054_business_invariants.sql", "utf8");
const audit = readFileSync("scripts/sql/business-invariants-preflight.sql", "utf8");
const snapshot = JSON.parse(readFileSync("drizzle/meta/0054_snapshot.json", "utf8"));
const tables = Object.values(schema).flatMap((value) => {
  try {
    return [getTableConfig(value as Parameters<typeof getTableConfig>[0])];
  } catch {
    return [];
  }
});
describe("CF-060 constraint rollout parity", () => {
  it.each([
    ["todo", "todo"],
    ["in_progress", "in_progress"],
    ["testing_qa", "testing_qa"],
    ["completed", "completed"],
    ["in_review", "testing_qa"],
    ["done", "completed"],
    ["none", "none"],
    [null, null],
  ])("normalizes column API value %s to %s", (input, expected) => {
    expect(createTaskColumnSchema.parse({ name: "Column", columnType: input }).columnType).toBe(
      expected,
    );
    expect(taskColumnUpdateRequestSchema.parse({ columnType: input }).columnType).toBe(expected);
  });
  it("rejects unsupported column types before persistence and preserves zero estimates", () => {
    expect(taskColumnUpdateRequestSchema.safeParse({ columnType: "unsupported" }).success).toBe(
      false,
    );
    expect(
      createTaskColumnSchema.safeParse({ name: "Column", columnType: "unsupported" }).success,
    ).toBe(false);
    expect(
      createTaskCommandSchema.parse({ title: "Task", projectId: "project", estimateMinutes: 0 })
        .estimateMinutes,
    ).toBe(0);
    expect(
      BUSINESS_INVARIANTS.find((rule) => rule.name === "cf060_tasks_estimate_minutes")?.expression,
    ).toBe('"estimate_minutes" >= 0');
  });
  it.each(BUSINESS_INVARIANTS)(
    "keeps $name aligned across schema, migration, audit and snapshot",
    (rule) => {
      const config = tables.find((table) => table.name === rule.table);
      const check = config?.checks.find((check) => check.name === rule.name);
      expect(check).toBeDefined();
      expect(new PgDialect().sqlToQuery(check!.value).sql).toBe(rule.expression);
      expect(snapshot.tables[`public.${rule.table}`].checkConstraints[rule.name].value).toBe(
        rule.expression,
      );
      expect(migration).toContain(`ADD CONSTRAINT "${rule.name}" CHECK (${rule.expression})`);
      expect(audit).toContain(`FROM "${rule.table}" WHERE (${rule.expression}) IS FALSE`);
    },
  );
  it("adds only reviewed checks and one relationship without replaying previous migrations", () => {
    expect(migration.match(/ADD CONSTRAINT/g)).toHaveLength(BUSINESS_INVARIANTS.length + 1);
    expect(migration.match(/CREATE (?:UNIQUE )?INDEX/g)).toHaveLength(1);
    expect(migration.indexOf('CREATE UNIQUE INDEX "outbound_webhooks_id_org_unique"')).toBeLessThan(
      migration.indexOf('ADD CONSTRAINT "webhook_deliveries_webhook_org_fk"'),
    );
    expect(migration).toContain("DEFERRABLE INITIALLY DEFERRED");
    expect(migration).not.toMatch(/\b(?:UPDATE|DELETE|DROP)\s+(?:TABLE|FROM|"[a-z_]+")/i);
    expect(migration.indexOf("LOCK TABLE")).toBeLessThan(
      migration.indexOf("CF060_BUSINESS_PREFLIGHT"),
    );
    expect(migration.indexOf("CF060_BUSINESS_PREFLIGHT")).toBeLessThan(
      migration.indexOf("CREATE UNIQUE INDEX"),
    );
  });
  it("accepts application states and both Stripe and local interval spellings", () => {
    for (const [table, column, values] of [
      ["tasks", "status", TASK_STATUS_VALUES],
      ["tasks", "priority", TASK_PRIORITY_VALUES],
      ["projects", "status", PROJECT_STATUS_VALUES],
      ["subscriptions", "billing_cycle", ["month", "year", "monthly", "yearly", "day", "week"]],
      ["invoices", "status", ["paid", "payment_failed", "refunded", "partially_refunded"]],
    ] as const) {
      const rule = BUSINESS_INVARIANTS.find(
        (rule) => rule.table === table && rule.name.endsWith(`_${column}`),
      )!;
      for (const value of values) expect(rule.expression).toContain(`'${value}'`);
    }
  });
});
