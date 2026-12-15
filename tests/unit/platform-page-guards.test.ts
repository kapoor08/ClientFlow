// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
describe("independent platform page authorization", () => {
  it("checks access before data reads in every admin page, including Flight requests", () => {
    let count = 0;
    function visit(dir: string) {
      for (const file of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, file.name);
        if (file.isDirectory()) visit(path);
        else if (file.name === "page.tsx") {
          const code = readFileSync(path, "utf8");
          const tree = ts.createSourceFile(
            path,
            code,
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TSX,
          );
          const fn = tree.statements.find(
            (node): node is ts.FunctionDeclaration =>
              ts.isFunctionDeclaration(node) &&
              !!node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword),
          );
          expect(fn?.body?.statements[0].getText(tree), path).toBe(
            "await requirePlatformAdminPage();",
          );
          count++;
        }
      }
    }
    visit(join(process.cwd(), "app/admin"));
    expect(count).toBeGreaterThanOrEqual(21);
  });
});
