// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { sql } from "drizzle-orm";
const mocks = vi.hoisted(() => ({ query: vi.fn(), transaction: vi.fn() }));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  return {
    db: drizzle({
      client: {
        query: mocks.query,
        transaction: mocks.transaction,
      } as unknown as import("@neondatabase/serverless").NeonQueryFunction<false, false>,
    }),
  };
});
import { db } from "@/server/db/client";
import { withTenant } from "@/server/db/with-tenant";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.query.mockImplementation((text: string, params: unknown[]) => ({ text, params }));
  mocks.transaction.mockResolvedValue([
    { rows: [{ set_config: "org" }] },
    { rows: [{ value: 1 }] },
    { rows: [{ value: 2 }] },
  ]);
});
describe("Neon HTTP transaction contract", () => {
  it("sets a bound transaction-local context before the unexecuted batch and removes only its result", async () => {
    const organizationId = "org' ; select 1 --";
    const result = await withTenant(organizationId, [
      db.execute(sql`select 1`),
      db.execute(sql`select 2`),
    ]);
    expect(result).toEqual([{ rows: [{ value: 1 }] }, { rows: [{ value: 2 }] }]);
    expect(mocks.transaction).toHaveBeenCalledOnce();
    expect(mocks.query.mock.calls[0][0]).toContain("set_config('app.current_org_id', $1, true)");
    expect(mocks.query.mock.calls[0][1]).toEqual([organizationId]);
    expect(mocks.query.mock.calls[0][0]).not.toContain(organizationId);
  });
  it.each(["", " ", "\0"])(
    "rejects invalid tenant identifier %j before database work",
    async (organizationId) => {
      await expect(withTenant(organizationId, [db.execute(sql`select 1`)])).rejects.toThrow();
      expect(mocks.query).not.toHaveBeenCalled();
    },
  );
  it.each([[], async () => {}])(
    "rejects empty batches and the retired interactive callback interface",
    async (input) => {
      await expect(withTenant("org", input as never)).rejects.toThrow("non-empty batch");
      expect(mocks.query).not.toHaveBeenCalled();
    },
  );
  it("does not return partial results on a batch failure", async () => {
    mocks.transaction.mockRejectedValue(new Error("transaction failed"));
    await expect(withTenant("org", [db.execute(sql`select 1`)])).rejects.toThrow(
      "transaction failed",
    );
  });
  it("keeps unsupported interactive transaction calls out of server code", () => {
    function files(dir: string): string[] {
      return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? files(join(dir, entry.name))
          : entry.name.endsWith(".ts")
            ? [join(dir, entry.name)]
            : [],
      );
    }
    const violations: string[] = [];
    for (const file of files("server")) {
      const source = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      function visit(node: ts.Node) {
        if (ts.isCallExpression(node)) {
          const callee = node.expression;
          if (
            (ts.isPropertyAccessExpression(callee) && callee.name.text === "transaction") ||
            (ts.isElementAccessExpression(callee) &&
              ts.isStringLiteral(callee.argumentExpression) &&
              callee.argumentExpression.text === "transaction")
          ) {
            // The restricted transport uses Neon's supported HTTP array batches.
            // Drizzle interactive callbacks remain prohibited everywhere.
            const nativeBatch =
              file.replaceAll("\\", "/") === "server/db/tenant-client.ts" &&
              ts.isPropertyAccessExpression(callee) &&
              ts.isIdentifier(callee.expression) &&
              ["client", "target"].includes(callee.expression.text) &&
              node.arguments.length > 0 &&
              ts.isArrayLiteralExpression(node.arguments[0]);
            if (!nativeBatch) violations.push(file);
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
    expect(violations).toEqual([]);
  });
});
