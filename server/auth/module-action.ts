import "server-only";
import type { ModulePermissions } from "@/config/role-permissions";

export type ModuleAction = "read" | "create" | "edit" | "delete" | "restore";
export type PermissionModule =
  | "clients"
  | "projects"
  | "tasks"
  | "files"
  | "time-tracking"
  | "analytics"
  | "portal-projects"
  | "portal-tasks"
  | "portal-files"
  | "portal-invoices";
const actionPermission = {
  read: "visible",
  create: "canCreate",
  edit: "canEdit",
  delete: "canDelete",
  restore: "canDelete",
} as const;

export class ModulePermissionDeniedError extends Error {
  readonly status = 403;
  readonly code = "PERMISSION_DENIED";
  constructor(
    readonly moduleKey: PermissionModule,
    readonly action: ModuleAction,
  ) {
    super(`You do not have permission to ${action} ${moduleKey}.`);
    this.name = "ModulePermissionDeniedError";
  }
}

export function moduleActionPermissions(permissions: ModulePermissions): ModulePermissions {
  const visible = permissions.visible === true;
  return {
    visible,
    canCreate: visible && permissions.canCreate === true,
    canEdit: visible && permissions.canEdit === true,
    canDelete: visible && permissions.canDelete === true,
  };
}

/** Restore reverses archival and uses the same delete authority. */
export function assertModuleAction(
  permissions: ModulePermissions,
  moduleKey: PermissionModule,
  action: ModuleAction,
): void {
  if (permissions.visible !== true || permissions[actionPermission[action]] !== true)
    throw new ModulePermissionDeniedError(moduleKey, action);
}

/** Optional selectors/search omit only an expected read denial, never other failures. */
export async function omitDeniedModuleRead<T, F>(
  load: () => Promise<T>,
  fallback: F,
): Promise<T | F> {
  try {
    return await load();
  } catch (error) {
    if (error instanceof ModulePermissionDeniedError && error.action === "read") return fallback;
    throw error;
  }
}
