import { resolve, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { builtinModules } from "node:module";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const local = (file) => relative(root, file).replaceAll("\\", "/");
const builtins = new Set(builtinModules.map((name) => name.replace(/^node:/, "")));

export const clientBoundaries = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      boundary:
        "Use shared client transport contracts; persistence/framework dependencies cross this layer boundary.",
      dynamic: "Use a literal dependency so the client layer boundary can be checked.",
    },
  },
  create(context) {
    const filename = context.filename,
      file = local(filename);
    const contract = file.startsWith("shared/contracts/");
    function check(node, source, typeOnly = false) {
      if (typeof source?.value !== "string") {
        context.report({ node, messageId: "dynamic" });
        return;
      }
      const name = source.value;
      const target = name.startsWith("@/")
        ? local(resolve(root, name.slice(2)))
        : name.startsWith(".")
          ? local(resolve(dirname(filename), name))
          : null;
      const normalized = target?.replace(/\.(?:ts|tsx|mjs)$/, "");
      const action =
        (file === "components/tables/ClientsTable.tsx" &&
          normalized === "server/actions/clients") ||
        (file === "components/clients/ClientNotesSection.tsx" &&
          normalized === "server/actions/client-notes");
      const forbidden = contract
        ? !typeOnly || !normalized?.startsWith("shared/contracts/")
        : ((normalized === "server" || normalized?.startsWith("server/")) && !action) ||
          normalized === "db" ||
          normalized?.startsWith("db/") ||
          normalized?.startsWith("../") ||
          /(?:^|\/)node_modules(?:\/|$)/.test(normalized || "") ||
          builtins.has(name.replace(/^node:/, "")) ||
          /^(?:server-only|drizzle-orm(?:\/|$)|@neondatabase\/|node:|pg(?:\/|$))/.test(name);
      if (forbidden) context.report({ node, messageId: "boundary" });
    }
    return {
      ImportDeclaration(node) {
        check(
          node,
          node.source,
          node.importKind === "type" ||
            (node.specifiers.length > 0 &&
              node.specifiers.every((item) => item.importKind === "type")),
        );
      },
      ExportNamedDeclaration(node) {
        if (node.source) check(node, node.source, node.exportKind === "type");
      },
      ExportAllDeclaration(node) {
        check(node, node.source, node.exportKind === "type");
      },
      ImportExpression(node) {
        check(node, node.source);
      },
      TSImportType(node) {
        check(node, node.source, true);
      },
      TSImportEqualsDeclaration(node) {
        if (node.moduleReference.type === "TSExternalModuleReference")
          check(node, node.moduleReference.expression);
      },
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "require")
          check(node, node.arguments[0]);
      },
    };
  },
};
