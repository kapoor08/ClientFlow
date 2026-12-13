import "server-only";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { projectFiles, projects } from "@/db/schema";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { resolveModulePermissionsForUser } from "@/server/auth/permissions";
import {
  assertModuleAction,
  moduleActionPermissions,
  type ModuleAction,
} from "@/server/auth/module-action";
import type { ModulePermissions } from "@/config/role-permissions";

export type FilesModuleAccess = ModulePermissions & {
  organizationId: string;
  /** Compatibility alias for upload permission; deletion uses canDelete. */
  canWrite: boolean;
  canReadProjects: boolean;
  canReadClients: boolean;
};

export async function getAuthorizedFilesAccess(
  userId: string,
  action: ModuleAction = "read",
): Promise<FilesModuleAccess | null> {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) return null;
  const client = context.roleKey === "client";
  const moduleKey = client ? "portal-files" : "files";
  const resolve = (key: string) =>
    resolveModulePermissionsForUser({
      organizationId: context.organizationId,
      roleKey: context.roleKey,
      roleConfig: context.rolePermissionsConfig,
      memberOverrides: context.memberPermissionOverrides,
      moduleKey: key,
    });
  const [files, projectAccess, clientAccess] = await Promise.all([
    resolve(moduleKey),
    resolve(client ? "portal-projects" : "projects"),
    resolve("clients"),
  ]);
  const permissions = moduleActionPermissions(
    client ? { ...files, canCreate: false, canEdit: false, canDelete: false } : files,
  );
  assertModuleAction(permissions, moduleKey, action);
  if (!client) assertModuleAction(projectAccess, "projects", "read");
  return {
    ...permissions,
    organizationId: context.organizationId,
    canWrite: permissions.canCreate,
    canReadProjects: projectAccess.visible === true,
    canReadClients: clientAccess.visible === true,
  };
}

/** Non-client scopes remain tenant-bound; clients must prove a unique live verified link. */
export async function getFilesReadScope(userId: string, access: FilesModuleAccess) {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context || context.organizationId !== access.organizationId) return sql`false`;
  return context.roleKey === "client"
    ? sql`exists (
    select 1 from projects file_access_project
    join clients file_access_client on file_access_client.id = file_access_project.client_id
      and file_access_client.organization_id = file_access_project.organization_id
    join "user" file_access_user on file_access_user.email = file_access_client.contact_email
    where file_access_project.id = ${projectFiles.projectId}
      and file_access_project.organization_id = ${access.organizationId}
      and file_access_project.deleted_at is null
      and file_access_client.deleted_at is null
      and file_access_user.id = ${userId} and file_access_user.email_verified = true
      and file_access_user.is_suspended = false and file_access_user.deleted_at is null
      and file_access_user.deletion_scheduled_at is null
      and (select count(*) from clients file_access_link where file_access_link.organization_id = ${access.organizationId}
        and file_access_link.contact_email = file_access_user.email and file_access_link.deleted_at is null) = 1
  )`
    : fileProjectScope(access.organizationId);
}

export function fileProjectScope(organizationId: string): SQL {
  return sql`exists (select 1 from projects file_access_project where file_access_project.id = ${projectFiles.projectId}
    and file_access_project.organization_id = ${organizationId} and file_access_project.deleted_at is null)`;
}
export function activeFileProject(organizationId: string, projectId: string) {
  return and(
    eq(projects.id, projectId),
    eq(projects.organizationId, organizationId),
    isNull(projects.deletedAt),
  );
}
