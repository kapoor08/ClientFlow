// @vitest-environment node
import { describe, expect, it } from "vitest";
import { databaseImports, databaseModule } from "../../scripts/rls/source-audit.mjs";
describe("RLS source inventory boundaries", () => {
  it.each([
    ["@/server/db/client", "app/api/example/route.ts"],
    ["../db/client", "server/security/example.ts"],
    ["./client.js", "server/db/example.ts"],
    ["..\\client", "server/db/nested/example.ts"],
  ])("normalizes local database import %s", (specifier, file) => {
    expect(databaseModule(specifier.replaceAll("\\", "/"), file)).toBe("server/db/client");
  });
  it.each([
    'import {db as storage} from "@/server/db/client"',
    'export {db} from "@/server/db/client"',
    'const storage=await import("@/server/db/client")',
    'const storage=require("@/server/db/client")',
  ])("tracks executable imports independent of aliases: %s", (source) => {
    expect(databaseImports(source)).toEqual(["@/server/db/client"]);
  });
  it("does not treat comments and strings as query ownership evidence", () => {
    expect(
      databaseImports('// import {db} from "@/server/db/client"\nconst text="@/server/db/client"'),
    ).toEqual([]);
  });
  it("does not turn type references into runtime coverage", () => {
    expect(databaseImports('import type {db} from "@/server/db/client"')).toEqual([]);
  });
});
