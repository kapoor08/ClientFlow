import "server-only";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { resolveModulePermissionsForUser } from "@/server/auth/permissions";
import { assertModuleAction, moduleActionPermissions, type ModuleAction } from "./module-action";
import { sql } from "drizzle-orm";
import { tasks } from "@/db/schema";

/** Never authorize a task through a foreign or archived parent project. */
export function taskProjectScope(organizationId: string) {
  return sql`exists (select 1 from projects task_access_project
    where task_access_project.id = ${tasks.projectId}
      and task_access_project.organization_id = ${organizationId}
      and task_access_project.deleted_at is null)`;
}

/** Workspace tasks require access to their project module; portal reads use a separate policy. */
export async function getAuthorizedTaskContext(userId: string, action: ModuleAction) {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) return null;
  const [tasks, projects] = await Promise.all(
    (["tasks", "projects"] as const).map((moduleKey) =>
      resolveModulePermissionsForUser({
        organizationId: context.organizationId,
        roleKey: context.roleKey,
        memberOverrides: context.memberPermissionOverrides,
        roleConfig: context.rolePermissionsConfig,
        moduleKey,
      }),
    ),
  );
  assertModuleAction(tasks, "tasks", action);
  assertModuleAction(projects, "projects", "read");
  return { ...context, taskPermissions: moduleActionPermissions(tasks) };
}

export async function getTaskModuleAccessForUser(userId: string) {
  const context = await getAuthorizedTaskContext(userId, "read");
  return context?.taskPermissions ?? null;
}
