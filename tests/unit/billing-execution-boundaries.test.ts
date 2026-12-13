// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
const mocks = vi.hoisted(() => ({ recovery: vi.fn() }));
vi.mock("@/server/billing/recovery", () => ({ runBillingRecovery: mocks.recovery }));
vi.mock("@/server/observability/logger", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
import { GET, POST } from "@/app/api/cron/billing-events/route";
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CRON_SECRET", "billing-recovery-fixture");
  mocks.recovery.mockResolvedValue({ events: { examined: 1 }, effects: { examined: 2 } });
});
afterEach(() => vi.unstubAllEnvs());
describe("billing event execution boundaries", () => {
  it("preparation cannot execute billing writes or external dispatch before fenced commit", () => {
    const text = readFileSync("server/billing/event-handlers.ts", "utf8");
    const source = ts.createSourceFile("event-handlers.ts", text, ts.ScriptTarget.Latest, true);
    const violations: string[] = [];
    function visit(node: ts.Node) {
      if (
        ts.isAwaitExpression(node) &&
        /^db\s*\./.test(node.expression.getText(source)) &&
        /\.\s*(insert|update|delete)\(/.test(node.expression.getText(source))
      )
        violations.push("awaited billing write");
      if (
        ts.isCallExpression(node) &&
        [
          "onSubscriptionChanged",
          "onInvoiceAvailable",
          "onPaymentFailed",
          "dispatchWebhookEvent",
          "captureServerEvent",
        ].includes(node.expression.getText(source))
      )
        violations.push(node.expression.getText(source));
      ts.forEachChild(node, visit);
    }
    visit(source);
    expect(violations).toEqual([]);
  });
  it("only the fenced processor invokes billing event preparation", () => {
    function files(dir: string): string[] {
      return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? files(join(dir, entry.name))
          : entry.name.endsWith(".ts")
            ? [join(dir, entry.name).replaceAll("\\", "/")]
            : [],
      );
    }
    const callers: string[] = [];
    for (const file of files("server")) {
      const text = readFileSync(file, "utf8");
      // Only candidate files can contain this exact AST call expression. Avoid
      // parsing every server module on every run while preserving the check.
      if (!text.includes("prepareBillingEvent")) continue;
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      function visit(node: ts.Node) {
        if (ts.isCallExpression(node) && node.expression.getText(source) === "prepareBillingEvent")
          callers.push(file);
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
    expect(callers).toEqual(["server/billing/event-processor.ts"]);
  });
  it.each([undefined, "Bearer wrong", "billing-recovery-fixture"])(
    "denies recovery before work for authorization %s",
    async (authorization) => {
      const response = await GET(
        new Request("https://app.example/recover", {
          headers: authorization ? { Authorization: authorization } : {},
        }),
      );
      expect(response.status).toBe(401);
      expect(mocks.recovery).not.toHaveBeenCalled();
    },
  );
  it("fails closed when the scheduler secret is not configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(new Request("https://app.example/recover"))).status).toBe(503);
    expect(mocks.recovery).not.toHaveBeenCalled();
  });
  it.each([GET, POST])(
    "runs bounded shared recovery only for authenticated scheduler calls",
    async (handler) => {
      const response = await handler(
        new Request("https://app.example/recover", {
          headers: { Authorization: "Bearer billing-recovery-fixture" },
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        ok: true,
        events: { examined: 1 },
        effects: { examined: 2 },
      });
      expect(mocks.recovery).toHaveBeenCalledOnce();
    },
  );
});
