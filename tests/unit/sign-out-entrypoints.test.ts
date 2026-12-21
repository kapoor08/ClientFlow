// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name).replaceAll("\\", "/");
    return entry.isDirectory() ? files(file) : /\.tsx?$/.test(file) ? [file] : [];
  });
}
describe("CF-062 sign-out entrypoint inventory", () => {
  it("keeps direct auth SDK logout calls in the shared retirement/navigation helper", () => {
    const calls: string[] = [];
    for (const file of [...files("components"), ...files("core"), ...files("app")]) {
      const text = readFileSync(file, "utf8");
      // Only these files can contain the imported SDK call inspected below.
      // Avoid building TypeScript ASTs for every unrelated UI module.
      // Escaped module strings/identifiers still need parsing: their decoded
      // AST values can match even when the raw source text does not.
      if (!text.includes("\\") && (!text.includes("auth-client") || !text.includes("signOut")))
        continue;
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      const aliases = new Set<string>();
      for (const statement of source.statements) {
        if (
          !ts.isImportDeclaration(statement) ||
          !ts.isStringLiteral(statement.moduleSpecifier) ||
          statement.moduleSpecifier.text !== "@/utils/auth-client"
        )
          continue;
        const imports = statement.importClause?.namedBindings;
        if (imports && ts.isNamedImports(imports))
          for (const binding of imports.elements)
            if ((binding.propertyName ?? binding.name).text === "authClient")
              aliases.add(binding.name.text);
      }
      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === "signOut" &&
          ts.isIdentifier(node.expression.expression) &&
          aliases.has(node.expression.expression.text)
        )
          calls.push(file);
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(calls).toEqual(["core/auth/repository.ts"]);
  });
  it.each([
    ["components/auth/SignOutButton.tsx", "useSignOut"],
    ["components/auth/AccountAccessControls.tsx", "signOutAndNavigate"],
    ["components/layout/public/PublicAccountActions.tsx", "useSignOut"],
    ["components/layout/admin/AdminShell.tsx", "signOutUser"],
    ["components/admin/api-keys/ApiKeyIssuanceGuide.tsx", "signOutAndNavigate"],
    ["components/security/SsoIdentitySection.tsx", "signOutAndNavigate"],
  ])("keeps %s connected to the shared logout path", (file, helper) => {
    const source = readFileSync(file, "utf8");
    expect(source).toContain(helper);
    expect(source).not.toMatch(/router\.(?:push|replace|refresh)\(/);
  });
});
