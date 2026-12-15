// @vitest-environment node
import { describe, it, expect } from "vitest";
import { Readable } from "node:stream";
import { spawnSync } from "node:child_process";
import {
  parseBootstrapOptions,
  validateBootstrapPassword,
  readBootstrapPassword,
} from "../../scripts/platform-admin/bootstrap.mjs";
const connection = "postgresql://fixture:private-connection-secret@127.0.0.1:1/bootstrap_fixture";
const args = [
  "--mode",
  "create",
  "--email",
  "synthetic@example.invalid",
  "--reason",
  "Approved initial bootstrap",
  "--approval-ref",
  "review-123",
  "--database-host",
  "127.0.0.1:1",
  "--database-name",
  "bootstrap_fixture",
  "--first-admin",
];
const env = { DATABASE_URL: connection };
describe("platform bootstrap invocation and secret handling", () => {
  it("is a no-contact dry run without apply", () =>
    expect(parseBootstrapOptions(args, env)).toMatchObject({
      apply: false,
      email: "synthetic@example.invalid",
      firstAdmin: true,
    }));
  it.each([
    { NODE_ENV: "production" },
    { VERCEL: "1" },
    { CI: "true" },
    { PLATFORM_ADMIN_PASSWORD: "private-password-marker" },
  ])("refuses unsafe runtime configuration %j", (extra) =>
    expect(() => parseBootstrapOptions(args, { ...env, ...extra })).toThrow(),
  );
  it.each([
    { extra: ["--password", "private-password-marker"] },
    { extra: ["--mode", "promote"] },
    { extra: ["--apply"] },
    { extra: ["--email", "duplicate@example.invalid"] },
  ])("rejects unsafe or ambiguous flags %j", ({ extra }) =>
    expect(() => parseBootstrapOptions([...args, ...extra], env)).toThrow(),
  );
  it("requires an explicit target and extra acknowledgement for a remote target", () => {
    expect(() =>
      parseBootstrapOptions(args, {
        DATABASE_URL: "postgresql://fixture:secret@host.example/remote",
      }),
    ).toThrow();
    const remote = args.map((value) =>
      value === "127.0.0.1:1" ? "host.example" : value === "bootstrap_fixture" ? "remote" : value,
    );
    expect(() =>
      parseBootstrapOptions(remote, {
        DATABASE_URL: "postgresql://fixture:secret@host.example/remote",
      }),
    ).toThrow();
    expect(
      parseBootstrapOptions([...remote, "--allow-remote"], {
        DATABASE_URL: "postgresql://fixture:secret@host.example/remote",
      }),
    ).toMatchObject({ host: "host.example", apply: false });
  });
  it.each([
    undefined,
    "Admin@123456",
    "a".repeat(20),
    " ALLlowercase123! ",
    "Aa1!".repeat(40),
    "Aa1!validpassword\nextra",
  ])("rejects weak or invalid passwords without echoing them", (password) => {
    expect(() => validateBootstrapPassword(password)).toThrow();
    try {
      validateBootstrapPassword(password);
      throw Error("expected rejection");
    } catch (error) {
      expect(String(error)).not.toContain(String(password));
    }
  });
  it("accepts a bounded strong stdin password and rejects excess/multiple lines", async () => {
    expect(await readBootstrapPassword(Readable.from(["Synthetic-Only!Password48\r\n"]))).toBe(
      "Synthetic-Only!Password48",
    );
    await expect(readBootstrapPassword(Readable.from(["a".repeat(513)]))).rejects.toThrow();
    await expect(
      readBootstrapPassword(Readable.from(["Synthetic-Only!Password48\nextra\n"])),
    ).rejects.toThrow();
  });
  it("refuses plaintext terminal input", async () => {
    const stream = Object.assign(Readable.from([]), { isTTY: true });
    await expect(readBootstrapPassword(stream)).rejects.toThrow();
  });
  it("CLI dry run never contacts the unreachable database or discloses its password", () => {
    const child = spawnSync(process.execPath, ["scripts/seed-platform-admin.mjs", ...args], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
      env: {
        SystemRoot: process.env.SystemRoot,
        PATH: process.env.PATH,
        DATABASE_URL: connection,
        NODE_ENV: "test",
      },
    });
    expect(child.status).toBe(0);
    expect(JSON.parse(child.stdout)).toMatchObject({ apply: false, databaseContacted: false });
    expect(child.stdout + child.stderr).not.toContain("private-connection-secret");
  });
});
