// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { eq, or, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
import { clients } from "@/db/schema";
import { tenantWhere, tenantRecordWhere } from "@/server/db/tenant-scope";

describe("CF-053 tenant query boundaries", () => {
  it.each(["", " org", "org ", "x".repeat(257), "org\0other"])(
    "rejects invalid scope %j",
    (org) => {
      expect(() => tenantWhere(clients, org)).toThrow();
    },
  );
  it.each(["", " id", "x".repeat(257), "id\0other"])("rejects invalid resource %j", (id) => {
    expect(() => tenantRecordWhere(clients, "org", id)).toThrow();
  });
  it("ANDs tenant and record predicates outside caller-supplied OR conditions", () => {
    const query = new PgDialect().sqlToQuery(
      tenantRecordWhere(clients, "org", "client", or(eq(clients.name, "A"), sql`true`)),
    );
    expect(query.sql).toMatch(/organization_id.* = \$1 and .*id.* = \$2 and \(.* or true\)/);
    expect(query.params).toEqual(["org", "client", "A"]);
  });
  it("binds identifiers as parameters", () => {
    const org = "org'; select 1; --";
    const query = new PgDialect().sqlToQuery(tenantWhere(clients, org));
    expect(query.sql).not.toContain(org);
    expect(query.params).toEqual([org]);
  });
  it.each(["clients", "projects", "tasks"])(
    "keeps ID-only mutation predicates out of core %s services",
    (name) => {
      const source = readFileSync(`server/${name}.ts`, "utf8");
      expect(source).not.toMatch(new RegExp(`\\.where\\(eq\\(${name}\\.id,`));
    },
  );
});
