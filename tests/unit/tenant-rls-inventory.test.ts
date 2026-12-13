// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
import * as domainSchema from "@/db/schema";
import * as authSchema from "@/db/auth-schema";
import { validateOwnershipInventory } from "@/db/tenant-ownership-v1.mjs";

const model = () => {
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
  const index = String(journal.entries.at(-1).idx).padStart(4, "0");
  return JSON.parse(readFileSync(`drizzle/meta/${index}_snapshot.json`, "utf8"));
};
describe("CF-053 explicit RLS ownership inventory", () => {
  it("also detects source tables introduced before a migration is generated", () => {
    const sourceTables = [
      ...new Set(
        Object.values({ ...domainSchema, ...authSchema })
          .filter((value) => is(value, PgTable))
          .map((table) => getTableConfig(table).name),
      ),
    ].sort();
    expect(sourceTables).toEqual(
      Object.values(model().tables)
        .map((table: unknown) => (table as { name: string }).name)
        .sort(),
    );
  });
  it("accounts for every modeled table, including inherited tenant ownership", () => {
    expect(validateOwnershipInventory(model())).toEqual({
      tables: 75,
      tenantTables: 48,
      globalTables: 26,
      sharedIdentityTables: 1,
    });
  });
  it("requires review when a new table is introduced", () => {
    const snapshot = model();
    snapshot.tables["public.unreviewed"] = { name: "unreviewed", columns: { organization_id: {} } };
    expect(() => validateOwnershipInventory(snapshot)).toThrow("inventory drift");
  });
  it("does not silently retain policies for a removed table", () => {
    const snapshot = model();
    delete snapshot.tables["public.clients"];
    expect(() => validateOwnershipInventory(snapshot)).toThrow("inventory drift");
  });
  it("rejects loss of a direct tenant identifier", () => {
    const snapshot = model();
    delete snapshot.tables["public.clients"].columns.organization_id;
    expect(() => validateOwnershipInventory(snapshot)).toThrow("Missing tenant column");
  });
  it("requires review if a child's tenant-parent relationship changes", () => {
    const snapshot = model();
    snapshot.tables["public.support_ticket_attachments"].foreignKeys = {};
    expect(() => validateOwnershipInventory(snapshot)).toThrow("ownership relationship");
  });
});
