import { dbForTenant } from "@/server/db/tenant-db";
import { reportDiagnostic } from "@/server/observability/diagnostics";
import { DomainError } from "@/server/domain-errors";
import "server-only";

import { and, asc, count, eq, ne } from "drizzle-orm";
import { user } from "@/db/auth-schema";
import { organizationMemberships, projectMembers, roles } from "@/db/schema";

import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { writeAuditLog } from "@/server/security/audit";
import { dispatchWebhookEvent } from "@/server/webhooks/dispatch";
import type { MemberPermissionOverrides } from "@/config/role-permissions";

export type TeamModuleAccess = {
  organizationId: string;
  userId: string;
  roleKey: string | null;
  canManage: boolean; // owner or admin
};

export type TeamMember = {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  image: string | null;
  roleKey: string;
  roleName: string;
  status: string;
  joinedAt: Date | null;
  projectCount: number;
  permissionOverrides: MemberPermissionOverrides | null;
};

export type AssignableRole = {
  id: string;
  key: string;
  name: string;
};

async function getTeamAccessForUser(userId: string): Promise<TeamModuleAccess | null> {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) return null;
  return {
    organizationId: context.organizationId,
    userId,
    roleKey: context.roleKey,
    canManage: context.roleKey === "owner" || context.roleKey === "admin",
  };
}

export async function listTeamMembersForUser(userId: string): Promise<{
  access: TeamModuleAccess | null;
  members: TeamMember[];
  assignableRoles: AssignableRole[];
}> {
  const access = await getTeamAccessForUser(userId);
  if (!access) return { access: null, members: [], assignableRoles: [] };

  const tenantDb = dbForTenant(access.organizationId);
  const [rows, roleRows] = await Promise.all([
    tenantDb
      .select({
        membershipId: organizationMemberships.id,
        userId: user.id,
        name: user.name,
        email: user.email,
        image: user.image,
        roleKey: roles.key,
        roleName: roles.name,
        status: organizationMemberships.status,
        joinedAt: organizationMemberships.joinedAt,
        permissionOverrides: organizationMemberships.permissionOverrides,
      })
      .from(organizationMemberships)
      .innerJoin(user, eq(organizationMemberships.userId, user.id))
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, access.organizationId),
          ne(organizationMemberships.status, "invited"),
        ),
      )
      .orderBy(asc(user.name)),

    tenantDb
      .select({ id: roles.id, key: roles.key, name: roles.name })
      .from(roles)
      .where(eq(roles.scope, "organization"))
      .orderBy(asc(roles.name)),
  ]);

  // Count projects each member belongs to in this org
  const projectCounts = await tenantDb
    .select({
      userId: projectMembers.userId,
      total: count(projectMembers.projectId),
    })
    .from(projectMembers)
    .where(eq(projectMembers.organizationId, access.organizationId))
    .groupBy(projectMembers.userId);

  const countMap = new Map(projectCounts.map((r) => [r.userId, r.total]));

  return {
    access,
    members: rows.map((r) => ({
      ...r,
      projectCount: countMap.get(r.userId) ?? 0,
      permissionOverrides: (r.permissionOverrides as MemberPermissionOverrides | null) ?? null,
    })),
    assignableRoles: roleRows,
  };
}

export async function updateMemberRoleForUser(
  userId: string,
  targetMembershipId: string,
  newRoleKey: string,
): Promise<void> {
  const access = await getTeamAccessForUser(userId);
  if (!access) throw DomainError.forbidden("No active organization found.");
  if (!access.canManage) throw DomainError.forbidden("You do not have permission to change roles.");

  const tenantDb = dbForTenant(access.organizationId);
  const roleRows = await tenantDb
    .select({ id: roles.id, key: roles.key })
    .from(roles)
    .where(and(eq(roles.scope, "organization"), eq(roles.key, newRoleKey)))
    .limit(1);

  const role = roleRows[0];
  if (!role) throw DomainError.validation("Invalid role.");
  if (newRoleKey === "owner" && access.roleKey !== "owner") {
    throw DomainError.forbidden("Only an owner can assign the Owner role.");
  }

  const existing = await tenantDb
    .select({ id: organizationMemberships.id, userId: organizationMemberships.userId })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.id, targetMembershipId),
        eq(organizationMemberships.organizationId, access.organizationId),
      ),
    )
    .limit(1);

  if (!existing[0]) throw DomainError.notFound("Member not found.");
  if (existing[0].userId === userId)
    throw DomainError.forbidden("You cannot change your own role.");

  await tenantDb
    .update(organizationMemberships)
    .set({ roleId: role.id, updatedAt: new Date() })
    .where(eq(organizationMemberships.id, targetMembershipId));
}

export async function updateMemberStatusForUser(
  userId: string,
  targetMembershipId: string,
  newStatus: "active" | "suspended",
): Promise<void> {
  const access = await getTeamAccessForUser(userId);
  if (!access) throw DomainError.forbidden("No active organization found.");
  if (!access.canManage)
    throw DomainError.forbidden("You do not have permission to manage members.");

  const tenantDb = dbForTenant(access.organizationId);
  const existing = await tenantDb
    .select({ id: organizationMemberships.id, userId: organizationMemberships.userId })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.id, targetMembershipId),
        eq(organizationMemberships.organizationId, access.organizationId),
      ),
    )
    .limit(1);

  if (!existing[0]) throw DomainError.notFound("Member not found.");
  if (existing[0].userId === userId)
    throw DomainError.forbidden("You cannot change your own status.");

  await tenantDb
    .update(organizationMemberships)
    .set({ status: newStatus, updatedAt: new Date() })
    .where(eq(organizationMemberships.id, targetMembershipId));

  writeAuditLog({
    organizationId: access.organizationId,
    actorUserId: userId,
    action: newStatus === "suspended" ? "member.suspended" : "member.reactivated",
    entityType: "membership",
    entityId: targetMembershipId,
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.team", error));
}

export async function updateMemberPermissionOverridesForUser(
  userId: string,
  targetMembershipId: string,
  overrides: MemberPermissionOverrides | null,
): Promise<void> {
  const access = await getTeamAccessForUser(userId);
  if (!access) throw DomainError.forbidden("No active organization found.");
  if (!access.canManage)
    throw DomainError.forbidden("You do not have permission to manage member permissions.");

  const tenantDb = dbForTenant(access.organizationId);
  const existing = await tenantDb
    .select({ id: organizationMemberships.id, userId: organizationMemberships.userId })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.id, targetMembershipId),
        eq(organizationMemberships.organizationId, access.organizationId),
      ),
    )
    .limit(1);

  if (!existing[0]) throw DomainError.notFound("Member not found.");

  await tenantDb
    .update(organizationMemberships)
    .set({ permissionOverrides: overrides, updatedAt: new Date() })
    .where(eq(organizationMemberships.id, targetMembershipId));

  writeAuditLog({
    organizationId: access.organizationId,
    actorUserId: userId,
    action: "member.permissions_updated",
    entityType: "membership",
    entityId: targetMembershipId,
    metadata: { overrides },
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.team", error));
}

export async function removeMemberForUser(
  userId: string,
  targetMembershipId: string,
): Promise<void> {
  const access = await getTeamAccessForUser(userId);
  if (!access) throw DomainError.forbidden("No active organization found.");
  if (!access.canManage)
    throw DomainError.forbidden("You do not have permission to remove members.");

  const tenantDb = dbForTenant(access.organizationId);
  const existing = await tenantDb
    .select({ id: organizationMemberships.id, userId: organizationMemberships.userId })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.id, targetMembershipId),
        eq(organizationMemberships.organizationId, access.organizationId),
      ),
    )
    .limit(1);

  if (!existing[0]) throw DomainError.notFound("Member not found.");
  if (existing[0].userId === userId) throw DomainError.forbidden("You cannot remove yourself.");

  await tenantDb
    .delete(organizationMemberships)
    .where(eq(organizationMemberships.id, targetMembershipId));

  writeAuditLog({
    organizationId: access.organizationId,
    actorUserId: userId,
    action: "member.removed",
    entityType: "membership",
    entityId: targetMembershipId,
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.team", error));

  dispatchWebhookEvent(access.organizationId, "team.member_removed", {
    membershipId: targetMembershipId,
    userId: existing[0].userId,
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.team", error));
}
