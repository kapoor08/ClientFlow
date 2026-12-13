// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertCriticalOptIn } from "../../scripts/critical-tests/run.mjs";
const require = createRequire(import.meta.url);
const { load } = require("js-yaml");
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("CF-087 browser gates", () => {
  it("routes only the exact owned Neon target and preserves its SQL payload", () => {
    const database = `postgresql://cf083:cf083-test-only@localhost:5432/cf083_${"a".repeat(32)}`;
    const preload = pathToFileURL(resolve("scripts/critical-tests/transport.mjs")).href;
    const probe = `
      globalThis.fetch = async (url, init) => ({url:String(url),body:init.body,connection:init.headers.get('Neon-Connection-String')});
      await import(${JSON.stringify(preload)});
      const result = await fetch('https://localhost/sql', {method:'POST',headers:{'Neon-Connection-String':process.env.NEON_DATABASE_URL},body:'original SQL payload'});
      let refused=false;
      try { await fetch('https://other.invalid/sql', {headers:{'Neon-Connection-String':'postgresql://other.invalid/app'}}); } catch { refused=true; }
      console.log(JSON.stringify({result,refused}));
    `;
    const env = {
      ...process.env,
      NODE_OPTIONS: "",
      CLIENTFLOW_CRITICAL_TESTS: "1",
      NEON_DATABASE_URL: database,
      CLIENTFLOW_DATABASE_HTTP_ENDPOINT: "http://127.0.0.1:12345/sql",
    };
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
      env,
      encoding: "utf8",
    });
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual({
      result: {
        url: "http://127.0.0.1:12345/sql",
        body: "original SQL payload",
        connection: database.replace("@localhost:", "@127.0.0.1:"),
      },
      refused: true,
    });
    const remote = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `await import(${JSON.stringify(preload)})`],
      { env: { ...env, NEON_DATABASE_URL: "postgresql://remote.invalid/app" }, encoding: "utf8" },
    );
    expect(remote.status).toBe(1);
    expect(remote.stderr).toContain("owned local database");
  });
  it("requires an explicit disposable-environment opt-in", () => {
    expect(() => assertCriticalOptIn({})).toThrow("Opt in");
    expect(() => assertCriticalOptIn({ CLIENTFLOW_CRITICAL_TESTS: "true" })).toThrow();
    expect(() => assertCriticalOptIn({ CLIENTFLOW_CRITICAL_TESTS: "1" })).not.toThrow();
  });

  it("refuses direct config execution and never reuses a server or saves credentials", async () => {
    vi.stubEnv("CLIENTFLOW_CRITICAL_TESTS", "");
    await expect(import("../../playwright.critical.config")).rejects.toThrow(
      "disposable critical-test runner",
    );
    vi.resetModules();
    vi.stubEnv("CLIENTFLOW_CRITICAL_TESTS", "1");
    vi.stubEnv("CLIENTFLOW_CRITICAL_APP_NAME", "cf087-app-owned");
    vi.stubEnv("CLIENTFLOW_CRITICAL_IDENTITY", "01234567-0123-4123-8123-0123456789ab");
    const { default: config } = await import("../../playwright.critical.config");
    expect(config.use?.baseURL).toBe("http://127.0.0.1:3187");
    expect(config.globalSetup).toBeUndefined();
    expect(config.webServer).toBeUndefined();
    expect(config.use?.storageState).toBeUndefined();
    expect(config.use?.trace).toBe("off");
    expect(config.use?.screenshot).toBe("off");
    expect(config.use?.video).toBe("off");
    expect(config.forbidOnly).toBe(true);
  }, 120000);

  it("runs browser gates on pull requests with disposable services and no live secrets", () => {
    const workflow = load(readFileSync(".github/workflows/ci.yml", "utf8"));
    expect(workflow.on).toHaveProperty("pull_request");
    const job = workflow.jobs["critical-browser"];
    expect(job.services.postgres.image).toBe("postgres:17");
    expect(job.steps).toContainEqual(
      expect.objectContaining({ run: "npx playwright install --with-deps chromium" }),
    );
    expect(job.steps).toContainEqual(
      expect.objectContaining({
        run: "node scripts/critical-tests/run.mjs",
        env: { CLIENTFLOW_CRITICAL_TESTS: "1", CLIENTFLOW_CRITICAL_DB_PORT: "5432" },
      }),
    );
    const csp = workflow.jobs["production-csp-browser"];
    expect(csp.steps).toContainEqual(
      expect.objectContaining({ run: "node scripts/test-csp-production.mjs" }),
    );
    for (const gate of [job, csp]) {
      expect(JSON.stringify(gate)).not.toContain("secrets.");
      expect(JSON.stringify(gate)).not.toContain("continue-on-error");
      expect(JSON.stringify(gate)).not.toContain("upload-artifact");
    }
  });

  it("has consistent dynamic parameter names throughout the actual Next route tree", () => {
    // Next refuses to start if sibling dynamic segments use different names,
    // even when their leaf routes differ (e.g. content versus cancel).
    const segments = new Map<string, string>();
    function visit(directory: string, parent: string) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const dynamic = /^(\[\[?)(?:\.\.\.)?[^\]]+\]\]?$/.test(entry.name);
        const kind = entry.name.startsWith("[[")
          ? "optional"
          : entry.name.startsWith("[...")
            ? "catchall"
            : "dynamic";
        if (dynamic) {
          const key = `${parent}/${kind}`;
          const previous = segments.get(key);
          expect(previous ?? entry.name, `conflicting parameter at ${directory}`).toBe(entry.name);
          segments.set(key, entry.name);
        }
        const invisible = /^\(.+\)$/.test(entry.name) || entry.name.startsWith("@");
        visit(
          join(directory, entry.name),
          invisible ? parent : `${parent}/${dynamic ? kind : entry.name}`,
        );
      }
    }
    visit("app", "");
    expect(segments.size).toBeGreaterThan(10);
  });
});
