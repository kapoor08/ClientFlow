import ts from "typescript";

// These suites exercise real SQL and rollback. Only their outer request/provider
// boundaries are synthetic; DB clients, schemas and domain behavior stay real.
const boundaries = {
  "admin-audit-feed.test.ts": ["@/server/auth/session", "next/cache"],
  "admin-number-input.test.ts": ["@/server/auth/session", "next/cache"],
  "admin-plan-change.test.ts": ["@/server/third-party/stripe"],
};

export function databaseMockViolations(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const violations = [];
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const expression = node.expression;
      if (
        ts.isPropertyAccessExpression(expression) &&
        ts.isIdentifier(expression.expression) &&
        ["vi", "vitest"].includes(expression.expression.text) &&
        ["mock", "doMock", "spyOn"].includes(expression.name.text)
      ) {
        const target = node.arguments[0];
        if (
          expression.expression.text !== "vi" ||
          expression.name.text !== "mock" ||
          !target ||
          !ts.isStringLiteral(target) ||
          !boundaries[file]?.includes(target.text)
        )
          violations.push(`${file}: unreviewed substitution`);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return violations;
}
