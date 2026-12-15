// @vitest-environment node
import { describe, it, expect } from "vitest";
import { safeProbeCheck } from "@/server/admin/probe-diagnostics";
import type { statusCheckResults } from "@/db/schema";
const check = (overrides: Record<string, unknown> = {}) =>
  ({
    id: "fixture",
    componentId: "component",
    checkedAt: new Date("2026-01-01T00:00:00Z"),
    success: false,
    latencyMs: null,
    httpStatus: null,
    error: "private untrusted error",
    ...overrides,
  }) as typeof statusCheckResults.$inferSelect;
describe("safe probe result projection", () => {
  it.each([
    [401, "Target authentication rejected"],
    [403, "Target authentication rejected"],
    [500, "Unexpected target HTTP status"],
  ])("categorizes HTTP %s", (httpStatus, category) =>
    expect(safeProbeCheck(check({ httpStatus })).category).toBe(category),
  );
  it.each([
    ["The status monitoring credential is not configured.", "Monitoring credential missing"],
    ["Signal stale (100m old, threshold 90m)", "Signal stale"],
    ['Signal "email_send_success" has never been observed', "Signal not observed"],
    ["private-secret-token", "Probe unavailable"],
  ])("projects reviewed error categories: %s", (error, category) => {
    const result = safeProbeCheck(check({ error }));
    expect(result.category).toBe(category);
    expect(result).not.toHaveProperty("error");
    expect(JSON.stringify(result)).not.toContain(error);
  });
  it("does not echo stored error text even on success", () => {
    expect(safeProbeCheck(check({ success: true, error: "secret" }))).toMatchObject({
      category: "Passed",
      checkedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(JSON.stringify(safeProbeCheck(check({ success: true, error: "secret" })))).not.toContain(
      "secret",
    );
  });
});
