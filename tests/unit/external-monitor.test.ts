// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { RequestOptions } from "node:https";
const mocks = vi.hoisted(() => ({ a: vi.fn(), aaaa: vi.fn(), cancel: vi.fn(), request: vi.fn() }));
vi.mock("node:dns/promises", () => ({
  Resolver: class {
    resolve4 = mocks.a;
    resolve6 = mocks.aaaa;
    cancel = mocks.cancel;
  },
}));
vi.mock("node:https", () => ({ request: mocks.request }));
import {
  publicUrl,
  resolveTarget,
  requestPublic,
} from "../../scripts/external-monitor/network.mjs";
import {
  collectMonitor,
  healthyReadiness,
  monitorConfiguration,
  monitorExitCode,
} from "../../scripts/external-monitor/probe.mjs";
const { load } = createRequire(import.meta.url)("js-yaml");
const config = {
  origin: "https://application.example.com",
  fallback: "https://communication.example.net/",
};
const env = {
  CLIENTFLOW_EXTERNAL_MONITOR_ENABLED: "1",
  CLIENTFLOW_MONITOR_ORIGIN: config.origin,
  CLIENTFLOW_MONITOR_FALLBACK_URL: config.fallback,
  CLIENTFLOW_MONITOR_INDEPENDENCE_REVIEW: "review/independent-host",
};
let status = 200,
  text = "body",
  type = "text/html",
  hang = false;
beforeEach(() => {
  vi.clearAllMocks();
  status = 200;
  text = "body";
  type = "text/html";
  hang = false;
  mocks.a.mockResolvedValue(["93.184.216.34"]);
  mocks.aaaa.mockResolvedValue([]);
  mocks.request.mockImplementation(
    (options: RequestOptions, callback: (response: unknown) => void) => {
      const req = Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn() });
      options.signal?.addEventListener(
        "abort",
        () => req.emit("error", new Error("synthetic timeout")),
        { once: true },
      );
      req.end.mockImplementation(() =>
        queueMicrotask(() => {
          if (hang) return;
          const response = Object.assign(new EventEmitter(), {
            statusCode: status,
            headers: { "content-type": type },
            destroyed: false,
            destroy: vi.fn(),
          });
          response.destroy.mockImplementation(() => {
            response.destroyed = true;
          });
          callback(response);
          if (!response.destroyed) response.emit("data", Buffer.from(text));
          if (!response.destroyed) response.emit("end");
        }),
      );
      return req;
    },
  );
});
const readiness = () => ({
  status: 200,
  type: "application/json",
  body: JSON.stringify({ status: "ok", db: "ok", ts: new Date().toISOString() }),
});
function transport(value: string) {
  return Promise.resolve(
    value.endsWith("/api/health")
      ? readiness()
      : { status: 200, type: "text/html", body: 'data-clientflow-emergency="1"' },
  );
}
describe("CF-094 independent monitor", () => {
  it("requires explicit enablement, canonical public origins and independence review", () => {
    expect(monitorConfiguration(env)).toEqual(config);
    for (const changes of [
      { CLIENTFLOW_EXTERNAL_MONITOR_ENABLED: "" },
      { CLIENTFLOW_MONITOR_ORIGIN: config.origin + "/status" },
      { CLIENTFLOW_MONITOR_FALLBACK_URL: config.origin + "/emergency" },
      { CLIENTFLOW_MONITOR_INDEPENDENCE_REVIEW: "" },
    ])
      expect(() => monitorConfiguration({ ...env, ...changes })).toThrow();
  });
  it.each([
    "http://example.com",
    "https://user:token@example.com",
    "https://example.com/?token=private",
    "https://example.com/#secret",
    "https://127.0.0.1",
    "https://0x7f000001",
    "https://[::1]",
    "https://app.internal",
    "https://example.com:8443",
    "https://example.com\\@localhost",
  ])("rejects unsafe configuration %s", (url) => expect(() => publicUrl(url)).toThrow());
  it("rejects mixed/private DNS without creating a connection", async () => {
    mocks.a.mockResolvedValue(["93.184.216.34", "127.0.0.1"]);
    await expect(resolveTarget(new URL(config.origin))).rejects.toThrow();
    await expect(requestPublic(config.origin)).rejects.toThrow();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.cancel).toHaveBeenCalled();
  });
  it("pins a public DNS answer while retaining TLS verification and excludes credentials", async () => {
    await expect(requestPublic(config.origin)).resolves.toMatchObject({ status: 200 });
    const options = mocks.request.mock.calls[0][0];
    expect(options).toMatchObject({
      hostname: "application.example.com",
      servername: "application.example.com",
      agent: false,
      rejectUnauthorized: true,
      method: "GET",
    });
    expect(Object.keys(options.headers).sort()).toEqual(["Accept", "User-Agent"]);
    const lookup = vi.fn();
    options.lookup("ignored", {}, lookup);
    expect(lookup).toHaveBeenCalledWith(null, "93.184.216.34", 4);
  });
  it("rejects redirects and oversized bodies", async () => {
    status = 302;
    await expect(requestPublic(config.origin)).rejects.toThrow();
    expect(mocks.request).toHaveBeenCalledTimes(1);
    status = 200;
    text = "x".repeat(65537);
    await expect(requestPublic(config.origin)).rejects.toThrow();
  });
  it("fails stalled HTTPS requests at their deadline", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    });
    hang = true;
    try {
      const result = requestPublic(config.origin);
      const assertion = expect(result).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(10001);
      await assertion;
    } finally {
      timeout.mockRestore();
      vi.useRealTimers();
    }
  });
  it("requires current successful JSON database readiness rather than HTTP 200 alone", () => {
    expect(healthyReadiness(readiness())).toBe(true);
    expect(healthyReadiness({ ...readiness(), body: '{"status":"degraded","db":"fail"}' })).toBe(
      false,
    );
    expect(healthyReadiness({ ...readiness(), body: "<html>error page</html>" })).toBe(false);
    expect(
      healthyReadiness({
        ...readiness(),
        body: JSON.stringify({ status: "ok", db: "ok", ts: "2000-01-01T00:00:00Z" }),
      }),
    ).toBe(false);
  });
  it.each(["application/jsonp", "text/application/json", "text/plain, application/json", ""])(
    "rejects misleading readiness media type %s",
    (type) => expect(healthyReadiness({ ...readiness(), type })).toBe(false),
  );
  it("accepts case-insensitive exact media types with charset parameters", async () => {
    expect(healthyReadiness({ ...readiness(), type: "Application/JSON; charset=utf-8" })).toBe(
      true,
    );
    const result = await collectMonitor(
      config,
      async (url: string) => ({
        ...(await transport(url)),
        type: url.endsWith("/api/health")
          ? "Application/JSON; charset=utf-8"
          : "Text/HTML; charset=utf-8",
      }),
      async () => {},
    );
    expect(monitorExitCode(result)).toBe(0);
  });
  it.each(["application", "fallback"])(
    "rejects misleading HTML media types on the %s surface",
    async (surface) => {
      const result = await collectMonitor(
        config,
        async (url: string) => {
          const response = await transport(url);
          return (surface === "application" && url === config.origin + "/") ||
            (surface === "fallback" && url === config.fallback)
            ? { ...response, type: "text/html-malformed" }
            : response;
        },
        async () => {},
      );
      expect(monitorExitCode(result)).toBe(1);
      expect(surface === "application" ? result.applicationState : result.fallbackReachable).toBe(
        surface === "application" ? "unavailable" : false,
      );
    },
  );
  it("checks two independent rounds and the fallback without claiming notification delivery", async () => {
    const send = vi.fn(transport);
    const result = await collectMonitor(config, send, async () => {});
    expect(send).toHaveBeenCalledTimes(5);
    expect(result).toMatchObject({
      applicationState: "reachable",
      fallbackReachable: true,
      requiresAttention: false,
      notificationDeliveryVerified: false,
    });
    expect(monitorExitCode(result)).toBe(0);
  });
  it("detects database failure while root HTML and independent communication remain reachable", async () => {
    const result = await collectMonitor(
      config,
      async (url: string) =>
        url.endsWith("/api/health") ? { ...readiness(), status: 503 } : transport(url),
      async () => {},
    );
    expect(
      result.rounds.every(
        (round: { application: boolean; databaseReadiness: boolean }) =>
          round.application && !round.databaseReadiness,
      ),
    ).toBe(true);
    expect(result.fallbackReachable).toBe(true);
    expect(monitorExitCode(result)).toBe(1);
  });
  it("handles application and communication outages and intermittent recovery without false green", async () => {
    const offline = await collectMonitor(
      config,
      async () => {
        throw new Error("private provider text");
      },
      async () => {},
    );
    expect(offline).toMatchObject({ applicationState: "unavailable", fallbackReachable: false });
    expect(JSON.stringify(offline)).not.toContain("private provider");
    let healthCalls = 0;
    const intermittent = await collectMonitor(
      config,
      async (url: string) => {
        if (url.endsWith("/api/health") && ++healthCalls === 2)
          return { ...readiness(), status: 503 };
        return transport(url);
      },
      async () => {},
    );
    expect(intermittent.applicationState).toBe("intermittent");
    expect(monitorExitCode(intermittent)).toBe(1);
    const missingFallback = await collectMonitor(
      config,
      async (url: string) =>
        url === config.fallback
          ? { status: 200, type: "text/html", body: "Wrong deployed site" }
          : transport(url),
      async () => {},
    );
    expect(missingFallback.applicationState).toBe("reachable");
    expect(monitorExitCode(missingFallback)).toBe(1);
  });
  it("runs separately from application CI/install/database and keeps monitoring opt-in", () => {
    const workflow = load(readFileSync(".github/workflows/external-monitor.yml", "utf8"));
    expect(workflow.on.schedule).toHaveLength(1);
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.probe.if).toContain("CLIENTFLOW_EXTERNAL_MONITOR_ENABLED");
    expect(workflow.jobs.probe.steps).toContainEqual(
      expect.objectContaining({ run: "node scripts/external-monitor/run.mjs" }),
    );
    for (const value of ["npm ci", "DATABASE_URL", "CRON_SECRET", "continue-on-error", "secrets."])
      expect(JSON.stringify(workflow)).not.toContain(value);
    expect(readFileSync(".github/workflows/ci.yml", "utf8")).toContain(
      "run: node scripts/external-monitor/drill.mjs",
    );
  });
});
