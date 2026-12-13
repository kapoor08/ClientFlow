// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
import { tasks, timeEntries } from "@/db/schema";

describe("CF-013 staged task relationship constraints", () => {
  const ddl = readFileSync(resolve("drizzle/0032_add_task_relationship_integrity.sql"), "utf8");
  it("creates all referenced unique indexes before adding foreign keys", () => {
    const firstForeignKey = ddl.indexOf('ALTER TABLE "tasks" ADD CONSTRAINT');
    for (const name of [
      "projects_id_org_unique",
      "task_board_columns_id_org_unique",
      "tasks_id_org_project_unique",
    ]) {
      expect(ddl.indexOf(`CREATE UNIQUE INDEX "${name}"`)).toBeGreaterThan(-1);
      expect(ddl.indexOf(`CREATE UNIQUE INDEX "${name}"`)).toBeLessThan(firstForeignKey);
    }
  });
  it("preserves historical rows and defers FK checks until existing delete actions finish", () => {
    const constraints = ddl.split("\n").filter((line) => line.startsWith("ALTER TABLE"));
    expect(constraints).toHaveLength(4);
    for (const statement of constraints) expect(statement).toContain("NOT VALID;");
    for (const statement of constraints.filter((line) => line.includes("FOREIGN KEY")))
      expect(statement).toContain("DEFERRABLE INITIALLY DEFERRED");
    expect(ddl).not.toMatch(/(?:DELETE FROM|UPDATE "tasks"|DROP TABLE)/);
  });
  it("binds a parent to the child's organization and project in the Drizzle schema", () => {
    const config = getTableConfig(tasks);
    const parent = config.foreignKeys
      .find((fk) => fk.getName() === "tasks_parent_project_org_fk")!
      .reference();
    expect(parent.columns.map((column) => column.name)).toEqual([
      "parent_task_id",
      "organization_id",
      "project_id",
    ]);
    expect(parent.foreignColumns.map((column) => column.name)).toEqual([
      "id",
      "organization_id",
      "project_id",
    ]);
    expect(config.checks.some((check) => check.name === "tasks_not_own_parent")).toBe(true);
  });
});

describe("CF-016 staged time-entry constraints", () => {
  const ddl = readFileSync(
    resolve("drizzle/0033_add_time_entry_relationship_integrity.sql"),
    "utf8",
  );
  it("preserves historical rows and existing delete actions during staged deployment", () => {
    const constraints = ddl.split("\n").filter((line) => line.startsWith("ALTER TABLE"));
    expect(constraints).toHaveLength(3);
    for (const line of constraints) expect(line).toContain("NOT VALID;");
    for (const line of constraints.filter((line) => line.includes("FOREIGN KEY")))
      expect(line).toContain("DEFERRABLE INITIALLY DEFERRED");
    expect(ddl).not.toMatch(/(?:DELETE FROM|DROP TABLE)/);
  });
  it("binds time tasks to their organization and project", () => {
    const config = getTableConfig(timeEntries);
    const task = config.foreignKeys
      .find((key) => key.getName() === "time_entries_task_project_org_fk")!
      .reference();
    expect(task.columns.map((column) => column.name)).toEqual([
      "task_id",
      "organization_id",
      "project_id",
    ]);
    expect(task.foreignColumns.map((column) => column.name)).toEqual([
      "id",
      "organization_id",
      "project_id",
    ]);
    expect(config.checks.some((check) => check.name === "time_entries_positive_minutes")).toBe(
      true,
    );
  });
});
