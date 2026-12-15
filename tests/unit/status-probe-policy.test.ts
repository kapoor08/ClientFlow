// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import type { ProbeConfig } from "@/db/schemas/status";
const mocks = vi.hoisted(() => ({ dns: vi.fn(), request: vi.fn(), stripe: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: mocks.dns }));
vi.mock("node:https", () => ({ request: mocks.request }));
vi.mock("@/server/third-party/stripe", () => ({ stripe: { balance: { retrieve: mocks.stripe } } }));
import { runProbe } from "@/server/status/probe";
import { approvedHttpProbe } from "@/server/status/probe-policy";
import { probeConfigSchema } from "@/schemas/admin/status-components";
const monitoringKey = "cf_synthetic_monitoring_only";
const http = (overrides: Record<string, unknown> = {}) =>
  ({
    kind: "http",
    url: "{APP_URL}/api/v1/clients",
    method: "GET",
    expectedStatus: 200,
    ...overrides,
  }) as ProbeConfig;
const authenticated = (overrides: Record<string, unknown> = {}) =>
  http({
    authHeader: "X-API-Key",
    authValueEnv: "STATUS_MONITORING_API_KEY",
    ...overrides,
  });
let status: number;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example");
  vi.stubEnv("STATUS_PROBE_ALLOWED_ORIGINS", "");
  vi.stubEnv("STATUS_PROBE_ALLOW_LOCAL", "");
  vi.stubEnv("STATUS_MONITORING_API_KEY", monitoringKey);
  status = 200;
  mocks.dns.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  mocks.request.mockImplementation((_options, callback) => {
    const request = Object.assign(new EventEmitter(), { end: vi.fn() });
    request.end.mockImplementation(() =>
      queueMicrotask(() => {
        callback(
          Object.assign(new EventEmitter(), {
            statusCode: status,
            headers: { location: "https://127.0.0.1/private" },
            destroy: vi.fn(),
          }),
        );
      }),
    );
    return request;
  });
});
afterEach(() => vi.unstubAllEnvs());
describe("HTTP probe destination and credential policy", () => {
  it("sends only the fixed monitoring key to the approved app endpoint", async () => {
    expect(await runProbe(authenticated())).toMatchObject({ success: true, httpStatus: 200 });
    expect(mocks.request.mock.calls[0][0]).toMatchObject({
      hostname: "app.example",
      servername: "app.example",
      path: "/api/v1/clients",
      headers: { "X-API-Key": monitoringKey },
      agent: false,
      rejectUnauthorized: true,
    });
  });
  it("pins the socket lookup to the validated public address despite a DNS change", async () => {
    await runProbe(http());
    mocks.dns.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    const callback = vi.fn();
    mocks.request.mock.calls[0][0].lookup("app.example", {}, callback);
    expect(callback).toHaveBeenCalledWith(null, "93.184.216.34", 4);
    expect(mocks.dns).toHaveBeenCalledTimes(1);
  });
  it("permits explicit extra HTTPS origins without credentials and preserves POST bodies", async () => {
    vi.stubEnv("STATUS_PROBE_ALLOWED_ORIGINS", "https://receiver.example");
    status = 400;
    expect(
      await runProbe(
        http({
          url: "https://receiver.example/hook",
          method: "POST",
          body: "{}",
          expectedStatus: 400,
        }),
      ),
    ).toMatchObject({ success: true, httpStatus: 400 });
    expect(mocks.request.mock.calls[0][0].headers).toEqual({});
    expect(mocks.request.mock.results[0].value.end).toHaveBeenCalledWith("{}");
  });
  it.each([
    { authValueEnv: "DATABASE_URL" },
    { authValueEnv: "STRIPE_SECRET_KEY" },
    { authValueEnv: "OTHER_SECRET" },
    { authHeader: "Authorization" },
    { authHeader: "Host" },
    { authHeader: "X-API-Key\r\nInjected: yes" },
    { authValueEnv: "" },
    { authHeader: "" },
    { method: "POST" },
    { url: "{APP_URL}/api/v1/clients?forward=1" },
    { url: "{APP_URL}/redirect/api/v1/clients" },
    { url: "https://attacker.example/api/v1/clients" },
    { body: "GET body" },
  ])("rejects credential misuse before networking: %j", async (overrides) => {
    expect((await runProbe(authenticated(overrides))).success).toBe(false);
    expect(mocks.dns).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("cannot send the monitoring key even to an explicitly approved extra origin", async () => {
    vi.stubEnv("STATUS_PROBE_ALLOWED_ORIGINS", "https://receiver.example");
    expect(
      (await runProbe(authenticated({ url: "https://receiver.example/api/v1/clients" }))).success,
    ).toBe(false);
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it.each([
    "https://attacker.example/",
    "https://app.example.attacker.example/",
    "http://app.example/",
    "https://app.example:8443/",
    "https://app.example@attacker.example/",
    "https://user:pass@app.example/",
    "https://app.example/#fragment",
    "https://app.example/\\attacker.example",
    "https://app.example/\npath",
    "https://127.0.0.1/",
    "https://2130706433/",
    "https://0x7f000001/",
    "https://[::1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://169.254.169.254/",
    "https://metadata.internal/",
    "{APP_URL}attacker.example/",
    "//attacker.example/",
  ])("rejects unapproved or unsafe destination %s", async (url) => {
    expect((await runProbe(http({ url }))).success).toBe(false);
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it.each([
    [{ address: "127.0.0.1", family: 4 }],
    [{ address: "169.254.169.254", family: 4 }],
    [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.1", family: 4 },
    ],
    [{ address: "::1", family: 6 }],
  ])("rejects nonpublic or mixed DNS answers: %j", async (...addresses) => {
    mocks.dns.mockResolvedValue(addresses);
    expect((await runProbe(http())).success).toBe(false);
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it.each([301, 302, 307, 308])(
    "rejects redirect %i without making a second request",
    async (redirectStatus) => {
      status = redirectStatus;
      expect((await runProbe(authenticated())).success).toBe(false);
      expect(mocks.request).toHaveBeenCalledTimes(1);
      expect(mocks.dns).toHaveBeenCalledTimes(1);
    },
  );
  it("reports the downstream authentication failure separately from cron HTTP success", async () => {
    status = 401;
    expect(await runProbe(authenticated())).toMatchObject({
      success: false,
      httpStatus: 401,
      error: "Expected status 200, got 401",
    });
  });
  it("fails closed on a missing credential without networking", async () => {
    vi.stubEnv("STATUS_MONITORING_API_KEY", "");
    expect((await runProbe(authenticated())).success).toBe(false);
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("does not expose raw network errors or configuration secrets", async () => {
    mocks.dns.mockRejectedValue(new Error(`private provider detail ${monitoringKey}`));
    const result = await runProbe(authenticated());
    expect(result.success).toBe(false);
    expect(JSON.stringify(result)).not.toContain(monitoringKey);
    expect(JSON.stringify(result)).not.toContain("private provider");
  });
  it.each([
    "http://receiver.example",
    "https://receiver.example/path",
    "https://127.0.0.1",
    "https://receiver.example?query=1",
  ])("rejects malformed additional origin %s", (value) => {
    vi.stubEnv("STATUS_PROBE_ALLOWED_ORIGINS", value);
    expect(() => approvedHttpProbe(http())).toThrow();
  });
  it("rejects stored malformed configurations safely", async () => {
    expect((await runProbe({ kind: "invalid" } as unknown as ProbeConfig)).success).toBe(false);
    expect(
      probeConfigSchema.safeParse(authenticated({ authValueEnv: "DATABASE_URL" })).success,
    ).toBe(false);
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("ignores the localhost opt-in in production", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://127.0.0.1:3187");
    vi.stubEnv("STATUS_PROBE_ALLOW_LOCAL", "1");
    expect((await runProbe(http())).success).toBe(false);
  });
  it("requires explicit opt-in for local development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://127.0.0.1:3187");
    expect((await runProbe(http())).success).toBe(false);
  });
  it("uses real pinned loopback HTTP only for the opted-in local app and rejects redirects", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("STATUS_PROBE_ALLOW_LOCAL", "1");
    const received: { path?: string; key?: string | string[] }[] = [];
    const server = createServer((req, res) => {
      received.push({ path: req.url, key: req.headers["x-api-key"] });
      if (req.url === "/redirect") {
        res.writeHead(302, { location: "/private" });
        res.end();
      } else {
        res.writeHead(200);
        res.end("fixture");
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address() as { port: number };
      vi.stubEnv("NEXT_PUBLIC_APP_URL", `http://localhost:${address.port}`);
      expect((await runProbe(authenticated())).success).toBe(true);
      expect(received).toEqual([{ path: "/api/v1/clients", key: monitoringKey }]);
      expect((await runProbe(http({ url: "{APP_URL}/redirect" }))).success).toBe(false);
      expect(received).toHaveLength(2);
      expect((await runProbe(http({ url: `http://localhost:${address.port + 1}/` }))).success).toBe(
        false,
      );
      expect(mocks.dns).not.toHaveBeenCalled();
      expect(mocks.request).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
