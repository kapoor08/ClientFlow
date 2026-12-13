import { describe, it, expect } from "vitest";
import { createWebhookSchema, updateWebhookSchema, WEBHOOK_EVENTS } from "@/schemas/webhooks";

const valid = { name: "Endpoint", url: "https://receiver.example/hooks", events: ["task.created"] };

describe("CF-049 strict webhook schemas", () => {
  it.each([
    null,
    [],
    "webhook",
    {},
    { ...valid, name: null },
    { ...valid, name: 42 },
    { ...valid, name: "  " },
    { ...valid, name: "x".repeat(201) },
    { ...valid, url: {} },
    { ...valid, url: "" },
    { ...valid, url: "/hooks" },
    { ...valid, url: `https://receiver.example/${"x".repeat(2048)}` },
    { ...valid, events: "task.created" },
    { ...valid, events: [] },
    { ...valid, events: [null] },
    { ...valid, events: [42] },
    { ...valid, events: ["invoice.overdue"] },
    { ...valid, events: ["task.created", "task.created"] },
    { ...valid, events: Array(13).fill("task.created") },
    { ...valid, secret: "attacker" },
    { ...valid, organizationId: "foreign" },
    { ...valid, createdByUserId: "foreign" },
    { ...valid, isActive: false },
  ])("rejects invalid create input %#", (input) => {
    expect(createWebhookSchema.safeParse(input).success).toBe(false);
  });
  it.each([
    null,
    [],
    {},
    { name: undefined },
    { isActive: undefined },
    { name: "" },
    { name: 12 },
    { name: "x".repeat(201) },
    { url: false },
    { url: "invalid" },
    { events: [] },
    { events: ["task.created", "invoice.overdue"] },
    { events: ["task.created", "task.created"] },
    { isActive: "false" },
    { isActive: 0 },
    { isActive: null },
    { name: "Renamed", secret: "attacker" },
    { name: "Renamed", organizationId: "foreign" },
    { name: "Renamed", createdByUserId: "foreign" },
  ])("rejects invalid update input %#", (input) => {
    expect(updateWebhookSchema.safeParse(input).success).toBe(false);
  });
  it("accepts every supported event exactly once and preserves catalog order", () => {
    expect(createWebhookSchema.parse({ ...valid, events: [...WEBHOOK_EVENTS] }).events).toEqual(
      WEBHOOK_EVENTS,
    );
  });
  it("normalizes whitespace and accepts exact length limits", () => {
    expect(
      createWebhookSchema.parse({ ...valid, name: "  Endpoint  ", url: ` ${valid.url} ` }),
    ).toEqual(valid);
    expect(
      createWebhookSchema.parse({
        ...valid,
        name: "n".repeat(200),
        url: `https://receiver.example/${"x".repeat(2023)}`,
      }).url,
    ).toHaveLength(2048);
    expect(updateWebhookSchema.parse({ name: "  Renamed  " })).toEqual({ name: "Renamed" });
  });
  it.each([
    { isActive: false },
    { isActive: true },
    { events: ["task.completed"] },
    { url: valid.url },
  ])("accepts independent patch fields %#", (input) => {
    expect(updateWebhookSchema.parse(input)).toEqual(input);
  });
});
