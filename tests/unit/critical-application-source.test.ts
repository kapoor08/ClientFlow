// @vitest-environment node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { copyApplicationSources } from "../../scripts/critical-tests/application-source.mjs";

describe("isolated application source completeness", () => {
  it("resolves shared type imports in a copied project while excluding local env files", () => {
    const directory = mkdtempSync(join(tmpdir(), "clientflow-source-test-"));
    const source = join(directory, "source");
    const target = join(directory, "target");
    try {
      for (const name of ["app", "types/admin"]) mkdirSync(join(source, name), { recursive: true });
      const contract = "export type Detail = { id: string };\n";
      writeFileSync(join(source, "types/admin/organization-detail.ts"), contract);
      writeFileSync(
        join(source, "app/page.tsx"),
        'import type { Detail } from "@/types/admin/organization-detail"; export type Page = Detail;\n',
      );
      writeFileSync(
        join(source, "tsconfig.json"),
        JSON.stringify({ compilerOptions: { paths: { "@/*": ["./*"] } } }),
      );
      for (const name of [".env", "app/.env.local", "types/.ENV.production"])
        writeFileSync(join(source, name), "SYNTHETIC_SENTINEL=must-not-be-copied\n");
      copyApplicationSources(source, target);
      const config = ts.readConfigFile(join(target, "tsconfig.json"), ts.sys.readFile);
      const options = ts.parseJsonConfigFileContent(config.config, ts.sys, target).options;
      const imported = ts.resolveModuleName(
        "@/types/admin/organization-detail",
        join(target, "app/page.tsx"),
        options,
        ts.sys,
      ).resolvedModule;
      expect(imported?.resolvedFileName.replaceAll("\\", "/")).toBe(
        join(target, "types/admin/organization-detail.ts").replaceAll("\\", "/"),
      );
      expect(readFileSync(imported!.resolvedFileName, "utf8")).toBe(contract);
      for (const name of [".env", "app/.env.local", "types/.ENV.production"])
        expect(existsSync(join(target, name))).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
