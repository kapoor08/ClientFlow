// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { diagnosticContext } from "@/server/observability/diagnostics";
import { reviewedEvent } from "@/server/observability/events";

it("records only reviewed email routing values without recipient or message content", () => {
  expect(reviewedEvent("email.route")).toBe("email.route");
  expect(
    diagnosticContext({ deliveryMode: "sync", to: "private@example.com", subject: "private" }),
  ).toEqual({ deliveryMode: "sync" });
  expect(diagnosticContext({ deliveryMode: "private@example.com" })).toEqual({});
});

vi.mock("inngest", () => ({
  Inngest: class {},
  EventSchemas: class {
    fromRecord() {
      return {};
    }
  },
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it.each([
  ["development", "fixture-key", false],
  ["test", "fixture-key", false],
  ["production", "", false],
  ["production", "fixture-key", true],
] as const)("routes email correctly in %s with key %s", async (environment, key, queued) => {
  vi.stubEnv("NODE_ENV", environment);
  vi.stubEnv("INNGEST_EVENT_KEY", key);
  const { isInngestConfigured } = await import("@/server/queue/inngest-client");
  expect(isInngestConfigured).toBe(queued);
});
