// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import ts from "typescript";

describe("PostCSS build configuration", () => {
  it("contains only the reviewed Tailwind plugin configuration and default export", () => {
    // Parse rather than import: a build configuration executes with the build
    // account's permissions. An incoming merge previously appended a loader.
    const source = ts.createSourceFile(
      "postcss.config.mjs",
      readFileSync("postcss.config.mjs", "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    );
    expect(source.statements).toHaveLength(2);
    const [statement, exported] = source.statements;
    expect(ts.isVariableStatement(statement)).toBe(true);
    if (!ts.isVariableStatement(statement)) throw new Error("Expected a static configuration");
    expect(statement.declarationList.declarations).toHaveLength(1);
    const declaration = statement.declarationList.declarations[0];
    expect(declaration.name.getText(source)).toBe("config");
    const value = declaration.initializer;
    if (!value || !ts.isObjectLiteralExpression(value)) throw new Error("Expected static plugins");
    expect(value.properties).toHaveLength(1);
    const plugins = value.properties[0];
    if (!ts.isPropertyAssignment(plugins)) throw new Error("Expected a plugin property");
    expect(plugins.name.getText(source)).toBe("plugins");
    if (!ts.isObjectLiteralExpression(plugins.initializer))
      throw new Error("Expected a plugin map");
    expect(plugins.initializer.properties).toHaveLength(1);
    const tailwind = plugins.initializer.properties[0];
    if (!ts.isPropertyAssignment(tailwind)) throw new Error("Expected the Tailwind plugin");
    expect(tailwind.name.getText(source)).toBe('"@tailwindcss/postcss"');
    if (!ts.isObjectLiteralExpression(tailwind.initializer))
      throw new Error("Expected static options");
    expect(tailwind.initializer.properties).toHaveLength(0);
    expect(ts.isExportAssignment(exported)).toBe(true);
    if (!ts.isExportAssignment(exported)) throw new Error("Expected a default export");
    expect(exported.isExportEquals).toBeFalsy();
    expect(exported.expression.getText(source)).toBe("config");
  });
});
