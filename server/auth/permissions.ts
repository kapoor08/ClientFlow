import { reportDiagnostic } from "@/server/observability/diagnostics";
import { DomainError } from "@/server/domain-errors";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { organizationSettings } from "@/db/schema";
import {
  resolveMemberEffectivePermissions,
  resolveRolePermissions,
  type MemberPermissionOverrides,
  type ModulePermissions,
  type RolePermissionsConfig,
} from "@/config/role-permissions";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { writeAuditLog } from "@/server/security/audit";

function createId() {
  return crypto.randomUUID();
}

const FULL_PERMISSIONS: ModulePermissions = {
  visible: true,
  canCreate: true,
  canEdit: true,
  canDelete: true,
};

const NO_PERMISSIONS: ModulePermissions = {
  visible: false,
  canCreate: false,
  canEdit: false,
  canDelete: false,
};

/**
 * Resolves the effective `ModulePermissions` for a (role, org, member-override)
 * triple. Owner / admin always returns full access; everyone else is gated by
 * the org's saved `RolePermissionsConfig` (and optional per-member overrides).
 *
 * Supply role and overrides from the server's current membership context,
 * never from request data. Domain operations must additionally check the
 * specific action with assertModuleAction before making changes.
 */
export async function resolveModulePermissionsForUser(opts: {
  organizationId: string;
  roleKey: string | null;
  moduleKey: string;
  memberOverrides?: MemberPermissionOverrides | null;
  roleConfig?: RolePermissionsConfig | null;
}): Promise<ModulePermissions> {
  if (opts.roleKey === "owner" || opts.roleKey === "admin") {
    return FULL_PERMISSIONS;
  }
  if (!opts.roleKey || !["manager", "member", "client"].includes(opts.roleKey))
    return NO_PERMISSIONS;
  // Portal clients cannot gain whole-workspace authority via stray override keys.
  if (opts.roleKey === "client" && !opts.moduleKey.startsWith("portal-")) return NO_PERMISSIONS;

  const orgRoleConfig =
    opts.roleConfig === undefined
      ? await getRolePermissionsForOrg(opts.organizationId)
      : resolveRolePermissions(opts.roleConfig);
  const effective = resolveMemberEffectivePermissions(
    opts.roleKey,
    orgRoleConfig,
    opts.memberOverrides ?? null,
  );
  return effective[opts.moduleKey] ?? NO_PERMISSIONS;
}

export async function getRolePermissionsForOrg(
  organizationId: string,
): Promise<RolePermissionsConfig> {
  const rows = await db
    .select({ rolePermissionsConfig: organizationSettings.rolePermissionsConfig })
    .from(organizationSettings)
    .where(eq(organizationSettings.organizationId, organizationId))
    .limit(1);

  const saved = rows[0]?.rolePermissionsConfig as RolePermissionsConfig | null;
  return resolveRolePermissions(saved);
}

export async function updateRolePermissionsForUser(
  userId: string,
  config: RolePermissionsConfig,
): Promise<void> {
  const ctx = await getOrganizationSettingsContextForUser(userId);

  if (!ctx) throw DomainError.forbidden("No active organization found.");
  if (!ctx.canManageSettings)
    throw DomainError.forbidden("Only organization admins can update role permissions.");

  await db
    .insert(organizationSettings)
    .values({
      id: createId(),
      organizationId: ctx.organizationId,
      requireEmailVerification: ctx.requireEmailVerification,
      rolePermissionsConfig: config,
    })
    .onConflictDoUpdate({
      target: organizationSettings.organizationId,
      set: { rolePermissionsConfig: config, updatedAt: new Date() },
    });

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "role_permissions.updated",
    entityType: "organization",
    entityId: ctx.organizationId,
  }).catch((error: unknown) =>
    reportDiagnostic("error", "application.server.auth.permissions", error),
  );
}
