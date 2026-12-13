import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, posix } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { sourceFiles } from "../verification/snapshot.mjs";

/** Inventory only: an import path or directory never proves authorization. */
export function databaseImports(text, file = "source.ts") {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const imports = new Set();
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier;
      const typeOnly = ts.isImportDeclaration(node)
        ? node.importClause?.isTypeOnly
        : node.isTypeOnly;
      if (!typeOnly && specifier && ts.isStringLiteral(specifier)) imports.add(specifier.text);
    }
    if (
      ts.isCallExpression(node) &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0]) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    )
      imports.add(node.arguments[0].text);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return [...imports];
}

/** Resolve local aliases and relative imports before classifying transports. */
export function databaseModule(specifier, file) {
  const name = specifier.startsWith("@/")
    ? specifier.slice(2)
    : specifier.startsWith(".")
      ? posix.normalize(posix.join(posix.dirname(file.replaceAll("\\", "/")), specifier))
      : specifier;
  return name.replace(/\.(?:[cm]?js|tsx?)$/, "");
}

export function auditDatabaseSource(root) {
  const modules = sourceFiles(root).filter((file) => /^(server|app)\/.*\.(ts|tsx)$/.test(file));
  const shared = [],
    restricted = [],
    boundaries = [],
    transports = [];
  for (const file of modules) {
    const imports = databaseImports(readFileSync(resolve(root, file), "utf8"), file).map(
      (specifier) => databaseModule(specifier, file),
    );
    if (imports.includes("server/db/client")) shared.push(file);
    if (imports.includes("server/db/tenant-client")) restricted.push(file);
    if (imports.includes("server/db/tenant-db")) boundaries.push(file);
    if (
      imports.some((specifier) =>
        ["@neondatabase/serverless", "drizzle-orm/neon-http", "pg", "postgres"].includes(specifier),
      )
    )
      transports.push(file);
  }
  return {
    ready: false,
    sharedClientModules: shared.length,
    restrictedClientConsumers: restricted.length,
    tenantBoundaryConsumers: boundaries.length,
    reason:
      "Each shared client consumer requires a reviewed tenant or privileged repository boundary; inventory is not runtime coverage.",
    reviewRequired: shared,
    restrictedConsumers: restricted,
    tenantBoundaries: boundaries,
    directTransportModules: transports,
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (
    process.argv.length > 3 ||
    (process.argv.length === 3 && process.argv[2] !== "--require-ready")
  )
    throw new Error("Only --require-ready is supported");
  const report = auditDatabaseSource(process.cwd());
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/rls-source-audit.json", JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({ ...report, reviewRequired: undefined, restrictedConsumers: undefined }),
  );
  // No allowlist or acknowledgement can turn this inventory into a rollout
  // approval. Replace this gate only with reviewed runtime coverage evidence.
  if (process.argv[2] === "--require-ready") process.exitCode = 1;
}
