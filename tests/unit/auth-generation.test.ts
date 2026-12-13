// @vitest-environment node
import { readFileSync } from "node:fs";
import { getAuthTables } from "@better-auth/core/db";
import { getTableColumns } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
  assertToolchain,
  assertExpectedSchema,
  offlineEnvironment,
} from "../../scripts/auth/policy.mjs";
import * as tables from "../../db/auth-schema";

vi.mock("@/server/organization-settings", () => ({ bootstrapWorkspaceForUser: vi.fn() }));
vi.mock("@/server/email/send", () => ({
  sendVerifyEmail: vi.fn(),
  sendPasswordReset: vi.fn(),
  sendSignInOtp: vi.fn(),
}));
vi.mock("@/server/auth/sign-in-failure-store", () => ({ signInFailures: {} }));
vi.mock("@/server/auth/sign-in-protection", () => ({
  createSignInProtection: () => ({ before: vi.fn(), after: vi.fn(), recover: vi.fn() }),
}));
vi.mock("@/server/security/turnstile", () => ({
  verifyTurnstileToken: vi.fn(),
  isTurnstileConfigured: false,
}));
vi.mock("@/server/auth/desktop-exchange-store", () => ({ consumeExchangeToken: vi.fn() }));
vi.mock("@/server/auth/email-delivery", () => ({ deliverAuthEmail: vi.fn() }));
vi.mock("@/server/auth/session-creation-guard", () => ({
  createAccountRequestGuard: () => vi.fn(),
  createSessionCreationGuard: () => vi.fn(),
}));
import { auth as runtime } from "../../server/auth/auth";
import { auth as generation } from "../../scripts/auth/config";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const installed = Object.fromEntries(
  ["better-auth", "@better-auth/core", "auth"].map((name) => [
    name,
    JSON.parse(readFileSync(`node_modules/${name}/package.json`, "utf8")).version,
  ]),
);
const project = (value: unknown) =>
  JSON.parse(
    JSON.stringify(value, (_key, item) => (typeof item === "function" ? "[function]" : item)),
  );

describe("CF-095 reproducible auth generation", () => {
  it("pins the installed runtime/core and local CLI to the exact reviewed lockfile", () => {
    expect(assertToolchain(manifest, lock, installed)).toBe("1.7.25");
    expect(manifest.scripts["auth:generate"]).toBe("node scripts/auth/run.mjs generate");
    expect(manifest.scripts["auth:secret"]).toBe("node scripts/auth/run.mjs secret");
    expect(manifest.scripts["db:setup"]).toBe("npm run db:migrate");
    expect(readFileSync(".github/workflows/ci.yml", "utf8")).toContain("run: npm run auth:check");
  });
  it.each(["runtime-range", "cli-mismatch", "installed-mismatch", "lock-mismatch"])(
    "rejects %s before executing a CLI",
    (problem) => {
      const pkg = structuredClone(manifest),
        tree = structuredClone(lock),
        found = { ...installed };
      if (problem === "runtime-range") pkg.dependencies["better-auth"] = "^1.7.25";
      if (problem === "cli-mismatch") pkg.devDependencies.auth = "1.7.24";
      if (problem === "installed-mismatch") found.auth = "1.7.24";
      if (problem === "lock-mismatch")
        tree.packages["node_modules/@better-auth/core"].version = "1.7.24";
      expect(() => assertToolchain(pkg, tree, found)).toThrow();
    },
  );
  it.each([
    "20.20.0",
    "22.11.0",
    "",
    "garbage",
    "22",
    "22.bad.0",
    "999999999999999999999.0.0",
    "24.17.0-rc.1",
  ])("rejects unsupported Node %s", (version) => {
    expect(() => assertToolchain(manifest, lock, installed, version)).toThrow("22.12");
  });
  it("has exactly the same schema as the actual runtime configuration and plugins", () => {
    expect(project(getAuthTables(generation.options))).toEqual(
      project(getAuthTables(runtime.options)),
    );
    const runtimePlugins = runtime.options.plugins!;
    const desktopPlugin = runtimePlugins.find((plugin) => plugin.id === "desktop-exchange");
    expect(desktopPlugin).toBeDefined();
    expect(desktopPlugin).not.toHaveProperty("schema");
  });
  it("maps every generated runtime field to maintained application columns", () => {
    const schema = getAuthTables(generation.options);
    const mapped = {
      user: tables.user,
      session: tables.session,
      account: tables.account,
      verification: tables.verification,
      twoFactor: tables.twoFactorTable,
    };
    expect(Object.keys(schema).sort()).toEqual(Object.keys(mapped).sort());
    for (const [model, table] of Object.entries(mapped)) {
      const columns = getTableColumns(table);
      for (const field of ["id", ...Object.keys(schema[model].fields)])
        expect(columns, `${model}.${field}`).toHaveProperty(field);
    }
    expect(getTableColumns(tables.user)).toHaveProperty("deletionScheduledAt");
    expect(getTableColumns(tables.user)).toHaveProperty("deletedAt");
    expect(getTableColumns(tables.user)).toHaveProperty("lastLoginAt");
    expect(getTableColumns(tables.twoFactorTable).failedVerificationCount.notNull).toBe(true);
  });
  it("requires two nonempty deterministic generations matching the reviewed baseline", () => {
    expect(() => assertExpectedSchema("a\r\n", "a\n", "a\n")).not.toThrow();
    expect(() => assertExpectedSchema("", "", "")).toThrow("empty");
    expect(() => assertExpectedSchema("a", "b", "a")).toThrow("nondeterministic");
    expect(() => assertExpectedSchema("new", "new", "reviewed")).toThrow("review");
  });
  it("does not inherit app credentials, preload options, proxy settings or telemetry", () => {
    expect(
      offlineEnvironment({
        PATH: "tools",
        DATABASE_URL: "private-db",
        BETTER_AUTH_SECRET: "private-secret",
        NODE_OPTIONS: "--require=untrusted",
        HTTPS_PROXY: "private-proxy",
        BETTER_AUTH_TELEMETRY: "1",
      }),
    ).toEqual({
      PATH: "tools",
      NODE_ENV: "test",
      BETTER_AUTH_TELEMETRY: "0",
      DO_NOT_TRACK: "1",
      NO_COLOR: "1",
      CI: "1",
    });
  });
});
