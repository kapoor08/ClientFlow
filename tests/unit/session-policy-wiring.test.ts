// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name).replaceAll("\\", "/");
    return entry.isDirectory() ? sources(file) : /\.tsx?$/.test(file) ? [file] : [];
  });
}

// Recovery policies must stay attached to these server-owned entry points.
// Adding a caller requires an explicit security review of its permitted effects.
function permittedAction(file: string): string | undefined {
  if (
    file.startsWith("app/api/admin/") ||
    file.startsWith("app/admin/") ||
    file.startsWith("server/actions/admin/") ||
    ["server/auth/admin-guard.ts", "server/auth/admin-page.ts"].includes(file)
  )
    return "platform-admin";
  if (
    file.startsWith("app/auth/") ||
    file.startsWith("app/api/auth/sso/") ||
    file.startsWith("app/invite/") ||
    [
      "app/ip-blocked/page.tsx",
      "app/unauthorized.tsx",
      "app/desktop/return-prep/route.ts",
      "server/organization-settings.ts",
    ].includes(file)
  )
    return "authentication";
  // This page permits MFA enrollment/proof only; it cannot run admin mutations.
  if (file === "app/account/security/page.tsx") return "platform-security";
  if (
    file.startsWith("app/(onboarding)/") ||
    ["app/plans/page.tsx", "server/actions/onboarding.ts"].includes(file)
  )
    return "onboarding";
  if (file.startsWith("app/api/billing/") || file.startsWith("app/(protected)/billing/"))
    return "billing";
  if (
    [
      "app/api/settings/my-data-export/route.ts",
      "app/api/settings/account-deletion/route.ts",
    ].includes(file)
  )
    return "data-rights";
  if (file.startsWith("app/api/security/sessions/") || file === "server/security/data.ts")
    return "session-controls";
  if (file === "app/api/org/switch/route.ts") return "workspace-switch";
  if (file === "server/actions/invite.ts") return "invitation";
}

describe("session policy entry-point inventory", () => {
  it("binds every direct page/API/action guard to a server-owned feature or reviewed purpose", () => {
    const violations: string[] = [];
    for (const file of [...sources("app"), ...sources("server")]) {
      // These are policy delegators, rather than business entry points.
      if (
        ["server/auth/session.ts", "server/api/helpers.ts", "app/(protected)/layout.tsx"].includes(
          file,
        )
      )
        continue;
      const source = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      function visit(node: ts.Node) {
        if (ts.isCallExpression(node)) {
          const callee = node.expression.getText(source);
          if (callee === "auth.api.getSession") violations.push(`${file}: raw identity bypass`);
          if (["getServerSession", "requireAuth", "getSessionAccess"].includes(callee)) {
            const options = node.arguments[0];
            const properties =
              options && ts.isObjectLiteralExpression(options) ? options.properties : [];
            const property = (name: string) =>
              properties.find((p) => p.name?.getText(source) === name);
            const action = property("action");
            if (action && ts.isPropertyAssignment(action)) {
              if (
                !ts.isStringLiteral(action.initializer) ||
                action.initializer.text !== permittedAction(file)
              )
                violations.push(`${file}: unreviewed recovery purpose`);
            } else {
              const feature = property("feature");
              if (
                !feature ||
                !ts.isPropertyAssignment(feature) ||
                (!ts.isStringLiteral(feature.initializer) &&
                  file !== "app/api/exports/[entity]/route.ts")
              )
                violations.push(`${file}: missing fixed feature`);
            }
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
    expect(violations).toEqual([]);
  });
});
