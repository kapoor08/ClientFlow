// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ headers: vi.fn() }));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
import { logger } from "@/server/observability/logger";
import {
  reportDiagnostic,
  safeRequestId,
  writeDiagnostic,
  safeQueryLogger,
} from "@/server/observability/diagnostics";
import { emitRateLimitEvent } from "@/server/rate-limit-events";
const id = "d2ceca42-a5bd-4719-a6f2-d4eda74e68aa";
const secrets = [
  "secret-token-sentinel",
  "private@example.test",
  "https://provider.invalid/path?token=secret-token-sentinel",
  "Bearer secret-token-sentinel",
  "OTP=937641",
  "postgres://private:password@db.invalid/database",
];
let outputs: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  outputs = ["log", "info", "debug", "warn", "error"].map((method) =>
    vi.spyOn(console, method as "log").mockImplementation(() => {}),
  );
  mocks.headers.mockResolvedValue(new Headers({ "x-request-id": id }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const lines = () => outputs.flatMap((output) => output.mock.calls).map(([line]) => String(line));
function noSecrets() {
  const text = lines().join("\n");
  for (const secret of secrets) expect(text).not.toContain(secret);
}
describe("CF-075 structured diagnostic privacy", () => {
  it("never writes SQL or bound parameters and suppresses query diagnostics in production", () => {
    vi.stubEnv("NODE_ENV", "development");
    safeQueryLogger.logQuery(`select '${secrets[0]}'`, secrets);
    expect(lines()).toHaveLength(1);
    expect(JSON.parse(lines()[0])).toMatchObject({ event: "database.query", level: "debug" });
    vi.stubEnv("NODE_ENV", "production");
    safeQueryLogger.logQuery(secrets[0], secrets);
    expect(lines()).toHaveLength(1);
    noSecrets();
  });
  it.each(["debug", "info", "warn", "error"] as const)(
    "does not leak strings, nested data, exceptions or spoofed envelope fields on %s",
    async (level) => {
      vi.stubEnv("NODE_ENV", "test");
      const context = {
        provider: "resend",
        attempt: 2,
        willRetry: true,
        token: secrets[0],
        email: secrets[1],
        url: secrets[2],
        authorization: secrets[3],
        password: secrets[4],
        connection: secrets[5],
        nested: { secrets },
        array: secrets,
        event: secrets[0],
        level: secrets[0],
        ts: secrets[0],
        requestId: secrets[0],
        errorMessage: secrets.join(" "),
        errorStack: secrets.join("\n"),
        error: new Error(secrets[0]),
      };
      if (level === "error")
        logger.error("email.send_failed", new Error(secrets.join(" ")), context);
      else logger[level]("email.send_failed", context);
      await vi.waitFor(() => expect(lines()).toHaveLength(1));
      expect(JSON.parse(lines()[0])).toMatchObject({
        level,
        event: "email.send_failed",
        provider: "resend",
        attempt: 2,
        willRetry: true,
        requestId: id,
      });
      expect(Object.keys(JSON.parse(lines()[0])).sort()).toEqual([
        "attempt",
        "event",
        "level",
        "provider",
        "requestId",
        "ts",
        "willRetry",
      ]);
      noSecrets();
    },
  );
  it("drops secrets disguised as allowed enum fields and dynamic event names", () => {
    for (const event of secrets)
      writeDiagnostic(
        "error",
        event,
        {
          provider: event,
          template: event,
          cron: event,
          reason: event,
          status: event,
          attempt: event,
        },
        event,
      );
    expect(lines()).toHaveLength(secrets.length);
    expect(lines().map((line) => JSON.parse(line).event)).toEqual(
      secrets.map(() => "application.unregistered_event"),
    );
    noSecrets();
  });
  it("does not invoke getters, serialization hooks or exception stringification", async () => {
    const hook = vi.fn(() => {
      throw new Error(secrets[0]);
    });
    const context = {
      get attempt() {
        return hook();
      },
      nested: { toJSON: hook },
      toString: hook,
      toJSON: hook,
    };
    logger.error(
      "email.send_failed",
      {
        toString: hook,
        get message() {
          return hook();
        },
        cause: { secrets },
      },
      context,
    );
    await vi.waitFor(() => expect(lines()).toHaveLength(1));
    expect(hook).not.toHaveBeenCalled();
    noSecrets();
  });
  it("bounds output for huge, circular, deeply nested, invalid and non-JSON values", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    writeDiagnostic("warn", "email.send_failed", {
      nested: circular,
      tags: new Array(100000).fill(secrets),
      provider: secrets[0].repeat(100000),
      attempt: Infinity,
      maxAttempts: NaN,
      elapsedMs: -1,
      total: 1e100,
      huge: BigInt(1),
      symbol: Symbol(secrets[0]),
    });
    expect(lines()).toHaveLength(1);
    expect(lines()[0].length).toBeLessThan(4096);
    expect(JSON.parse(lines()[0])).toEqual({
      event: "email.send_failed",
      level: "warn",
      ts: expect.any(String),
    });
    noSecrets();
  });
  it("uses the same boundary for browser/background raw diagnostics and rate-limit events", () => {
    reportDiagnostic("error", "application.app.global.error", new Error(secrets.join(" ")), {
      secrets,
    });
    emitRateLimitEvent("error", {
      event: "rate_limit.unavailable",
      limiter: "other",
      reason: "configuration",
      retryAfterSeconds: 30,
      context: secrets,
    });
    expect(lines()).toHaveLength(2);
    expect(JSON.parse(lines()[1])).toMatchObject({
      event: "rate_limit.unavailable",
      limiter: "other",
      reason: "configuration",
      retryAfterSeconds: 30,
    });
    noSecrets();
  });
  it("does not crash or log a fallback exception when console output fails", async () => {
    vi.mocked(console.error).mockImplementation(() => {
      throw new Error(secrets[0]);
    });
    expect(() => reportDiagnostic("error", "email.send_failed", secrets)).not.toThrow();
    logger.error("email.send_failed", new Error(secrets[0]));
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledTimes(2));
    expect(console.warn).not.toHaveBeenCalled();
  });
  it("omits untrusted correlation strings and handles missing request scope", async () => {
    mocks.headers
      .mockResolvedValueOnce(new Headers({ "x-request-id": secrets[2] }))
      .mockRejectedValueOnce(new Error(secrets[0]));
    logger.info("email.send_failed");
    logger.info("email.send_failed");
    await vi.waitFor(() => expect(lines()).toHaveLength(2));
    for (const line of lines()) expect(JSON.parse(line).requestId).toBeUndefined();
    expect(safeRequestId(id.toUpperCase())).toBe(id);
    noSecrets();
  });
  it("suppresses debug output in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    logger.debug("email.send_failed", { attempt: 1 });
    writeDiagnostic("debug", "email.send_failed");
    expect(lines()).toEqual([]);
  });
});
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    return entry.isDirectory() ? files(path) : /\.tsx?$/.test(path) ? [path] : [];
  });
}
it("prevents raw-console and Sentry/breadcrumb bypasses in application sources", () => {
  const violations: string[] = [];
  for (const path of ["app", "server", "core", "components"].flatMap(files)) {
    if (path === "server/observability/diagnostics.ts") continue;
    const source = readFileSync(path, "utf8");
    if (!/console|sentry/i.test(source)) continue;
    const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node) {
      if (
        (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
        node.expression.getText(ast) === "console"
      )
        violations.push(path);
      if (ts.isImportDeclaration(node) && /sentry/i.test(node.moduleSpecifier.getText(ast)))
        violations.push(path);
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
  expect(violations).toEqual([]);
  expect(readFileSync("package.json", "utf8")).not.toContain("@sentry/");
  // Whole-repository filesystem/AST scan: use the same IO budget as coverage CI.
}, 30000);
