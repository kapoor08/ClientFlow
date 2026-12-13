import "server-only";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { resolveModulePermissionsForUser } from "@/server/auth/permissions";
import {
  assertModuleAction,
  moduleActionPermissions,
  type ModuleAction,
} from "@/server/auth/module-action";
import { projects, tasks, timeEntries } from "@/db/schema";
import { sql } from "drizzle-orm";

export async function getTimeEntryContext(userId: string, action?: ModuleAction, forTask = false) {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) return null;
  const [time, project, task] = await Promise.all(
    (["time-tracking", "projects", "tasks"] as const).map((moduleKey) =>
      resolveModulePermissionsForUser({
        organizationId: context.organizationId,
        roleKey: context.roleKey,
        roleConfig: context.rolePermissionsConfig,
        memberOverrides: context.memberPermissionOverrides,
        moduleKey,
      }),
    ),
  );
  if (action) {
    assertModuleAction(time, "time-tracking", action);
    assertModuleAction(project, "projects", "read");
    if (forTask) assertModuleAction(task, "tasks", "read");
  }
  const access = moduleActionPermissions(time);
  if (project.visible !== true)
    Object.assign(access, { visible: false, canCreate: false, canEdit: false, canDelete: false });
  return {
    ...context,
    timeAccess: {
      ...access,
      canReadTasks: task.visible === true,
      canDeleteOthers: access.canDelete && context.canManageSettings === true,
    },
  };
}

export async function getTimeEntryAccessForUser(userId: string) {
  return (await getTimeEntryContext(userId))?.timeAccess ?? null;
}

/** Exclude malformed links consistently without discarding valid historical work. */
export function validTimeEntryScope(organizationId: string) {
  return sql`exists (select 1 from ${projects} time_project where time_project.id = ${timeEntries.projectId}
    and time_project.organization_id = ${organizationId})
    and ${timeEntries.minutes} > 0
    and (${timeEntries.taskId} is null or exists (select 1 from ${tasks} time_task where time_task.id = ${timeEntries.taskId}
    and time_task.organization_id = ${organizationId} and time_task.project_id = ${timeEntries.projectId}))`;
}
