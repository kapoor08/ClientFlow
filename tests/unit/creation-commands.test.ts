// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  issueCommandActor,
  assertCommandCapability,
  type CommandActor,
} from "@/server/commands/actor";
import {
  createClientCommandSchema,
  createProjectCommandSchema,
  createTaskCommandSchema,
  projectBudgetCents,
  commandDate,
} from "@/schemas/creation-commands";

describe("CF-052 command trust and canonical input", () => {
  it("rejects a forged or copied actor even when it claims every grant", () => {
    const issued = issueCommandActor({ kind: "session", organizationId: "org", userId: "user" }, [
      "clients:create",
    ]);
    expect(() => assertCommandCapability(issued, "clients:create")).not.toThrow();
    expect(() => assertCommandCapability({ ...issued }, "clients:create")).toThrow();
    expect(() =>
      assertCommandCapability(JSON.parse(JSON.stringify(issued)) as CommandActor, "clients:create"),
    ).toThrow();
    expect(() => assertCommandCapability(issued, "tasks:create")).toThrow();
    expect(Object.isFrozen(issued)).toBe(true);
    expect(Object.isFrozen(issued.capabilities)).toBe(true);
  });
  it("takes a private copy of grants and gives API keys no user identity", () => {
    const grants: ("clients:create" | "tasks:create")[] = ["clients:create"];
    const actor = issueCommandActor({ kind: "api-key", organizationId: "org" }, grants);
    grants.push("tasks:create");
    expect(actor.userId).toBeNull();
    expect(() => assertCommandCapability(actor, "tasks:create")).toThrow();
  });
  it.each(["", " org", "org ", "x".repeat(257)])(
    "rejects invalid principal %j",
    (organizationId) => {
      expect(() =>
        issueCommandActor({ kind: "api-key", organizationId }, ["clients:create"]),
      ).toThrow();
    },
  );
  it.each([
    [createClientCommandSchema, { name: "Client", organizationId: "foreign" }],
    [
      createProjectCommandSchema,
      { name: "Project", clientId: "client", createdByUserId: "foreign" },
    ],
    [createTaskCommandSchema, { title: "Task", projectId: "project", reporterUserId: "foreign" }],
  ])("rejects authority fields supplied to the command", (schema, input) => {
    expect(schema.safeParse(input).success).toBe(false);
  });
  it("normalizes optional client text and email once", () => {
    expect(
      createClientCommandSchema.parse({
        name: " Client ",
        company: "  ",
        contactEmail: " A@EXAMPLE.COM ",
      }),
    ).toMatchObject({
      name: "Client",
      company: null,
      contactEmail: "a@example.com",
      status: "active",
    });
  });
  it.each(["active", "unknown", ""])("rejects unsupported project status %j", (status) => {
    expect(
      createProjectCommandSchema.safeParse({ name: "Project", clientId: "client", status }).success,
    ).toBe(false);
  });
  it.each(["-1", "1.001", "1e3", "12garbage", "21474836.48", "9".repeat(100)])(
    "rejects lossy or overflowing money %j",
    (value) => {
      expect(() => projectBudgetCents(value)).toThrow();
    },
  );
  it.each([
    ["0", 0],
    ["0.29", 29],
    [" 12.3 ", 1230],
    ["21474836.47", 2147483647],
    ["", null],
  ])("converts %j without floating point rounding", (value, cents) => {
    expect(projectBudgetCents(String(value))).toBe(cents);
  });
  it.each(["nonsense", "", {}, 123, "2026-99-99"])("rejects invalid wire date %j", (value) => {
    expect(() => commandDate(value)).toThrow();
  });
  it("keeps valid dates and optional dates", () => {
    expect(commandDate("2026-11-30T12:00:00.000Z")?.toISOString()).toBe("2026-11-30T12:00:00.000Z");
    expect(commandDate(undefined)).toBeNull();
    expect(commandDate(null)).toBeNull();
  });
});
