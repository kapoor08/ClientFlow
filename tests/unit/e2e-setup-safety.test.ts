// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { assertE2EOptIn, e2eArguments } from "../../scripts/e2e/options.mjs";
import { assertReadyWorkspace, e2eEnvironment, type WorkspaceProof } from "../e2e/environment";
import globalSetup from "../e2e/global-setup";

const owned: string[] = [];
function fixture() {
  const root = resolve("test-results");
  mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, "cf087-app-"));
  owned.push(directory);
  const identity = randomUUID();
  mkdirSync(join(directory, "public"));
  writeFileSync(join(directory, "public", `__cf087_${identity}.txt`), identity);
  for (const [key, value] of Object.entries({
    CLIENTFLOW_E2E_TESTS: "1",
    CLIENTFLOW_CRITICAL_TESTS: "1",
    CLIENTFLOW_CRITICAL_APP_NAME: basename(directory),
    CLIENTFLOW_CRITICAL_IDENTITY: identity,
    PLAYWRIGHT_BASE_URL: "",
    TEST_USER_EMAIL: "",
    TEST_USER_PASSWORD: "",
  }))
    vi.stubEnv(key, value);
  return e2eEnvironment();
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
  for (const directory of owned.splice(0)) rmSync(directory, { recursive: true, force: true });
});
describe("CF-088 fail-closed E2E setup", () => {
  it("loads through the real Playwright CLI without launching browsers or using saved state", () => {
    const environment = fixture();
    const result = spawnSync(
      process.execPath,
      [
        resolve("node_modules/@playwright/test/cli.js"),
        "test",
        "--config=playwright.config.ts",
        "--project=authenticated",
        "--grep=CF-088",
        "--list",
      ],
      {
        cwd: process.cwd(),
        env: { ...process.env, NODE_OPTIONS: "" },
        windowsHide: true,
        encoding: "utf8",
        timeout: 90000,
      },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(
      "CF-088 provisioned owner state reaches the intended workspace",
    );
    expect(existsSync(environment.statePath)).toBe(false);
  }, 120000);
  it("routes npm E2E commands through the owned runner and exercises setup in CI", () => {
    const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts;
    expect(scripts["test:e2e"]).toBe("node scripts/e2e/run.mjs");
    expect(scripts["test:e2e:ui"]).toBe("node scripts/e2e/run.mjs --ui");
    const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
    expect(workflow).toContain("run: npm run test:e2e -- --project=authenticated --grep=CF-088");
    expect(workflow).toContain('CLIENTFLOW_E2E_TESTS: "1"');
  });
  it("rejects missing opt-in, supplied application URLs and credential overrides", () => {
    expect(() => assertE2EOptIn({})).toThrow("Opt in");
    for (const url of [
      "https://production.example",
      "http://localhost:3000",
      "http://127.0.0.1:3187@remote.invalid",
    ])
      expect(() => assertE2EOptIn({ CLIENTFLOW_E2E_TESTS: "1", PLAYWRIGHT_BASE_URL: url })).toThrow(
        "supplied application URL",
      );
    expect(() =>
      assertE2EOptIn({ CLIENTFLOW_E2E_TESTS: "1", TEST_USER_EMAIL: "person@example.invalid" }),
    ).toThrow("synthetic accounts");
    expect(() =>
      assertE2EOptIn({ CLIENTFLOW_E2E_TESTS: "1", TEST_USER_PASSWORD: "override" }),
    ).toThrow();
  });
  it("prevents CLI options from selecting another config or setup", () => {
    expect(e2eArguments(["--project=authenticated", "--grep=CF-088"])).toEqual([
      "--project=authenticated",
      "--grep=CF-088",
    ]);
    for (const arg of [
      "--config=other.ts",
      "--global-setup=other.ts",
      "--output=public",
      "--project=other",
      "--grep=",
    ])
      expect(() => e2eArguments([arg])).toThrow("Supported E2E arguments");
  });
  it("requires an owned marker and uses unique ignored state with no server reuse or credential artifacts", async () => {
    vi.stubEnv("CLIENTFLOW_E2E_TESTS", "");
    await expect(import("../../playwright.config")).rejects.toThrow("Opt in");
    vi.resetModules();
    const environment = fixture();
    const { default: config } = await import("../../playwright.config");
    expect(config.webServer).toBeUndefined();
    expect(config.use).toMatchObject({
      baseURL: "http://127.0.0.1:3187",
      trace: "off",
      screenshot: "off",
      video: "off",
    });
    expect(
      config.projects?.find((project) => project.name === "authenticated")?.use?.storageState,
    ).toBe(environment.statePath);
    expect(environment.statePath).toContain("test-results");
    vi.stubEnv("CLIENTFLOW_CRITICAL_APP_NAME", "../foreign");
    expect(() => e2eEnvironment()).toThrow("disposable environment");
  }, 120000);
  it("rejects plans/onboarding, foreign identities, partial permissions and tenant leaks", () => {
    const valid: WorkspaceProof = {
      url: "http://127.0.0.1:3187/clients",
      organizationId: "gate-org-a",
      userId: "gate-user-owner",
      roleKey: "owner",
      canManage: true,
      canCreateClient: true,
      clientIds: ["gate-client-a"],
    };
    expect(() => assertReadyWorkspace(valid)).not.toThrow();
    for (const patch of [
      ...["/plans", "/onboarding", "/onboarding/complete", "/auth/sign-in"].map((path) => ({
        url: "http://127.0.0.1:3187" + path,
      })),
      { url: "https://other.invalid/clients" },
      { organizationId: "gate-org-b" },
      { userId: "another-user" },
      { roleKey: "member" },
      { canManage: false },
      { canCreateClient: false },
      { clientIds: [] },
      { clientIds: ["gate-client-a", "gate-client-b"] },
    ])
      expect(() => assertReadyWorkspace({ ...valid, ...patch })).toThrow("owner permissions");
  });
  for (const mismatch of [true, false])
    it(
      mismatch
        ? "refuses authentication against a different server"
        : "fails sign-in without registering or saving stale state",
      async () => {
        const environment = fixture();
        writeFileSync(environment.statePath, "stale state must never be reused");
        const close = vi.fn(async () => {});
        const page = {
          goto: vi.fn(async () => {}),
          getByLabel: () => ({ fill: async () => {} }),
          getByRole: () => ({ click: async () => {} }),
          waitForResponse: async () => ({ status: () => 401 }),
        };
        const newPage = vi.fn(async () => page);
        const browser = {
          close,
          newContext: async () => ({
            setDefaultTimeout: () => {},
            setDefaultNavigationTimeout: () => {},
            request: {
              get: async () => ({
                status: () => 200,
                text: async () => (mismatch ? "other-server" : environment.identity),
              }),
            },
            newPage,
          }),
        };
        vi.spyOn(chromium, "launch").mockResolvedValue(browser as unknown as Browser);
        await expect(globalSetup()).rejects.toThrow(
          mismatch ? "identity mismatch" : "no registration fallback",
        );
        expect(existsSync(environment.statePath)).toBe(false);
        expect(close).toHaveBeenCalledOnce();
        if (mismatch) expect(newPage).not.toHaveBeenCalled();
        else expect(page.goto.mock.calls).toEqual([["/auth/sign-in?redirectTo=/clients"]]);
      },
    );
});
