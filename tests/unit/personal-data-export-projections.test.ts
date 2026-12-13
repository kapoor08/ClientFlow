// @vitest-environment node
import { readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it } from "vitest";

it("requires reviewed literal projections so future schema columns cannot silently enter personal exports", () => {
  const source = ts.createSourceFile(
    "personal-export.ts",
    readFileSync("server/gdpr/personal-export.ts", "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  let selections = 0;
  const violations: string[] = [];
  function visit(node: ts.Node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "select"
    ) {
      selections++;
      const projection = node.arguments[0];
      if (!projection || !ts.isObjectLiteralExpression(projection)) {
        violations.push("Implicit or unreviewed selection");
      } else if (projection.properties.some((p) => ts.isSpreadAssignment(p))) {
        violations.push("Projection expands unreviewed schema fields");
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  expect(selections).toBeGreaterThan(0);
  expect(violations).toEqual([]);
});
