import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildImportPlan, executeImport, findCliEntry } from "./import-vercel-env.mjs";

const preview = { environment: "preview", branch: "develop", type: "secret" };

test("discovers bin-only Vercel packages without an importable main entry", () => {
  const directory = mkdtempSync(join(tmpdir(), "clientflow-vercel-bin-"));
  try {
    const packageDirectory = join(directory, "node_modules", "vercel");
    mkdirSync(join(packageDirectory, "dist"), { recursive: true });
    const entry = join(packageDirectory, "dist", "vc.js");
    writeFileSync(entry, "// synthetic CLI fixture\n");
    for (const bin of [{ vercel: "./dist/vc.js" }, "./dist/vc.js"]) {
      writeFileSync(
        join(packageDirectory, "package.json"),
        JSON.stringify({ name: "vercel", bin }),
      );
      assert.equal(findCliEntry({ locations: [directory] }), entry);
    }
    writeFileSync(
      join(packageDirectory, "package.json"),
      JSON.stringify({ name: "vercel", bin: { vercel: "./missing.js" } }),
    );
    assert.throws(() => findCliEntry({ locations: [directory] }), /Could not locate/);
  } finally {
    // Only remove the directory created by mkdtemp above.
    rmSync(directory, { recursive: true, force: true });
  }
});

test("requires explicit scope and type, and rejects mixed branch targets", () => {
  for (const options of [
    {},
    { ...preview, environment: undefined },
    { ...preview, type: undefined },
    { ...preview, branch: undefined },
    { ...preview, branch: "main" },
    { ...preview, environment: "production" },
  ])
    assert.throws(() => buildImportPlan(options, "DATABASE_URL=fixture"));
});

test("parses quoted dotenv values without expanding shell or environment expressions", () => {
  const value = "fixture # value=$HOME;$(command)&literal";
  const plan = buildImportPlan(preview, `# fixture\r\nDATABASE_URL='${value}'\r\n`);
  assert.equal(plan[0].value, value);
  assert.deepEqual(plan[0].args, [
    "env",
    "add",
    "DATABASE_URL",
    "--environment",
    "preview",
    "--git-branch",
    "develop",
    "--type",
    "secret",
    "--yes",
  ]);
});

test("validates every entry before execution and rejects public secrets and invalid names", () => {
  assert.throws(() =>
    buildImportPlan(preview, "DATABASE_URL=fixture\nNEXT_PUBLIC_APP_URL=https://fixture.invalid"),
  );
  assert.throws(() => buildImportPlan(preview, "DATABASE_URL=fixture\nEMPTY="));
  assert.throws(() => buildImportPlan(preview, "BAD.NAME=fixture"));
  assert.throws(() => buildImportPlan(preview, "# no entries"));
});

test("allows empty Config overrides and rejects development Inngest in Production", () => {
  assert.equal(
    buildImportPlan({ ...preview, type: "config" }, "NEXT_PUBLIC_POSTHOG_KEY=")[0].value,
    "",
  );
  const production = { environment: "production", type: "config" };
  assert.throws(() => buildImportPlan(production, "INNGEST_ENV=develop"));
  assert.ok(
    !buildImportPlan(production, "BETTER_AUTH_URL=https://fixture.invalid")[0].args.includes(
      "--git-branch",
    ),
  );
});

test("passes secrets only through stdin and hides all CLI output", () => {
  const plan = buildImportPlan(preview, "CRON_SECRET=synthetic-private-value");
  const messages = [];
  executeImport(
    plan,
    "fixture-cli.mjs",
    (command, args, options) => {
      assert.ok(!args.includes(plan[0].value));
      assert.equal(options.input, plan[0].value);
      assert.equal(options.shell, undefined);
      assert.deepEqual(options.stdio, ["pipe", "pipe", "pipe"]);
      return { status: 0, stdout: plan[0].value, stderr: plan[0].value };
    },
    (message) => messages.push(message),
  );
  assert.deepEqual(messages, ["Added CRON_SECRET"]);
});

test("stops on failure without printing provider errors or processing later entries", () => {
  const plan = buildImportPlan(preview, "FIRST=fixture\nSECOND=fixture\nTHIRD=fixture");
  let calls = 0;
  assert.throws(
    () =>
      executeImport(
        plan,
        "fixture-cli.mjs",
        () => {
          calls++;
          return { status: calls === 1 ? 0 : 1, stderr: "provider-secret-echo" };
        },
        () => {},
      ),
    /SECOND; 1 earlier variables/,
  );
  assert.equal(calls, 2);
});
