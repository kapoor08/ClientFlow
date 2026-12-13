import { dbForTenant } from "@/server/db/tenant-db";
import { reportDiagnostic } from "@/server/observability/diagnostics";
import { DomainError } from "@/server/domain-errors";
import { and, asc, eq, ne, isNull } from "drizzle-orm";
import {
  getWorkspaceScope,
  validateWorkspaceId,
  workspaceConflict,
} from "@/server/auth/workspace-scope";
import { cache } from "react";
import { getActiveOrgIdFromCookie } from "@/server/auth/active-org";
import { user } from "@/db/auth-schema";
import { organizationMemberships, organizations, organizationSettings, roles } from "@/db/schema";
import type { RolePermissionsConfig, MemberPermissionOverrides } from "@/config/role-permissions";
import { db } from "@/server/db/client";
import { writeAuditLog } from "@/server/security/audit";
import { assertOrganizationSso } from "@/server/security/sso-policy";
import { ssoConfigSchema } from "@/schemas/sso";
import { parsePublicHttpsUrl } from "@/server/security/outbound-http";

const ACTIVE_MEMBERSHIP_STATUS = "active";
const MANAGE_SETTINGS_ROLE_KEYS = new Set(["owner", "admin"]);
const ROLE_DISPLAY_NAMES = {
  owner: "Owner",
  admin: "Admin",
  manager: "Manager",
  member: "Member",
  client: "Client",
} as const;

export type OrganizationRoleKey = keyof typeof ROLE_DISPLAY_NAMES;

export type OrganizationSettingsContext = {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  timezone: string | null;
  currencyCode: string | null;
  requireEmailVerification: boolean;
  logoUrl: string | null;
  brandColor: string | null;
  sessionTimeoutHours: number | null;
  ipAllowlist: string[] | null;
  ssoConfig: Record<string, unknown> | null;
  roleKey: string | null;
  canManageSettings: boolean;
  rolePermissionsConfig: RolePermissionsConfig | null;
  memberPermissionOverrides: MemberPermissionOverrides | null;
  onboardingCompletedAt: Date | null;
};

export function getOrganizationRoleLabel(roleKey: string | null) {
  if (!roleKey) {
    return "Account";
  }

  return ROLE_DISPLAY_NAMES[roleKey as OrganizationRoleKey] ?? "Account";
}

export function getWorkspaceHomeHrefForRole(roleKey: string | null) {
  switch (roleKey) {
    case "client":
      return "/client-portal";
    case "owner":
    case "admin":
    case "manager":
    case "member":
    default:
      return "/dashboard";
  }
}

type BootstrapWorkspaceInput = {
  id: string;
  name: string;
  email: string;
};

type UpdateOrganizationSettingsInput = {
  name: string;
  slug: string;
  timezone: string;
  currencyCode: string;
  requireEmailVerification: boolean;
};

type EmailVerificationPolicy = {
  userId: string | null;
  name: string;
  createdAt: Date | null;
  updatedAt: Date | null;
  emailVerified: boolean;
  requireEmailVerification: boolean;
};

function createId() {
  return crypto.randomUUID();
}

function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 48);
}

function getDefaultOrganizationName(name: string, email: string) {
  const cleanName = name.trim();

  if (cleanName) {
    const firstName = cleanName.split(/\s+/)[0];
    return `${firstName}'s Workspace`;
  }

  const emailPrefix = email.split("@")[0]?.trim() || "clientflow";
  return `${emailPrefix}'s Workspace`;
}

async function ensureRole(scope: string, key: string, name: string) {
  const existingRole = await db
    .select({
      id: roles.id,
    })
    .from(roles)
    .where(and(eq(roles.scope, scope), eq(roles.key, key)))
    .limit(1);

  if (existingRole[0]) {
    return existingRole[0].id;
  }

  const roleId = createId();

  try {
    await db.insert(roles).values({
      id: roleId,
      scope,
      key,
      name,
      isSystem: true,
    });

    return roleId;
  } catch {
    const retriedRole = await db
      .select({
        id: roles.id,
      })
      .from(roles)
      .where(and(eq(roles.scope, scope), eq(roles.key, key)))
      .limit(1);

    if (retriedRole[0]) {
      return retriedRole[0].id;
    }

    throw new Error("Unable to initialize the default role.");
  }
}

async function getUniqueOrganizationSlug(name: string) {
  const baseSlug = slugify(name) || "workspace";
  let candidate = baseSlug;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const existingOrganization = await db
      .select({
        id: organizations.id,
      })
      .from(organizations)
      .where(eq(organizations.slug, candidate))
      .limit(1);

    if (!existingOrganization[0]) {
      return candidate;
    }

    candidate = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;
  }

  return `${baseSlug}-${Date.now().toString(36)}`;
}

export async function bootstrapWorkspaceForUser(input: BootstrapWorkspaceInput) {
  const existingMembership = await db
    .select({
      id: organizationMemberships.id,
    })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.userId, input.id),
        eq(organizationMemberships.status, ACTIVE_MEMBERSHIP_STATUS),
      ),
    )
    .limit(1);

  if (existingMembership[0]) {
    return;
  }

  const ownerRoleId = await ensureRole("organization", "owner", "Owner");
  const organizationId = createId();
  const organizationName = getDefaultOrganizationName(input.name, input.email);
  const organizationSlug = await getUniqueOrganizationSlug(organizationName);

  await db.insert(organizations).values({
    id: organizationId,
    name: organizationName,
    slug: organizationSlug,
    timezone: "UTC",
    currencyCode: "USD",
  });

  await db.insert(organizationSettings).values({
    id: createId(),
    organizationId,
    requireEmailVerification: false,
  });

  await db.insert(organizationMemberships).values({
    id: createId(),
    organizationId,
    userId: input.id,
    roleId: ownerRoleId,
    status: ACTIVE_MEMBERSHIP_STATUS,
    joinedAt: new Date(),
  });
}

async function loadOrganizationSettingsContextForUser(
  userId: string,
  organizationId?: string,
): Promise<OrganizationSettingsContext | null> {
  const [activeOrgId, rows] = await Promise.all([
    organizationId !== undefined ? Promise.resolve(organizationId) : getActiveOrgIdFromCookie(),
    db
      .select({
        organizationId: organizations.id,
        organizationName: organizations.name,
        organizationSlug: organizations.slug,
        timezone: organizations.timezone,
        currencyCode: organizations.currencyCode,
        requireEmailVerification: organizationSettings.requireEmailVerification,
        logoUrl: organizationSettings.logoUrl,
        brandColor: organizationSettings.brandColor,
        sessionTimeoutHours: organizationSettings.sessionTimeoutHours,
        ipAllowlist: organizationSettings.ipAllowlist,
        ssoConfig: organizationSettings.ssoConfig,
        rolePermissionsConfig: organizationSettings.rolePermissionsConfig,
        onboardingCompletedAt: organizationSettings.onboardingCompletedAt,
        memberPermissionOverrides: organizationMemberships.permissionOverrides,
        roleKey: roles.key,
      })
      .from(organizationMemberships)
      .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
      .leftJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
      .leftJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.status, ACTIVE_MEMBERSHIP_STATUS),
          eq(organizations.isActive, true),
          eq(organizations.status, "active"),
          isNull(organizations.deletedAt),
          organizationId !== undefined ? eq(organizations.id, organizationId) : undefined,
        ),
      )
      .orderBy(asc(organizationMemberships.createdAt)),
  ]);

  // Prefer the cookie-selected org; fall back to oldest membership
  const row =
    organizationId !== undefined
      ? rows.find((r) => r.organizationId === organizationId)
      : ((activeOrgId ? rows.find((r) => r.organizationId === activeOrgId) : null) ?? rows[0]);

  if (!row) {
    return null;
  }

  const roleKey = row.roleKey ?? null;

  return {
    organizationId: row.organizationId,
    organizationName: row.organizationName,
    organizationSlug: row.organizationSlug,
    timezone: row.timezone,
    currencyCode: row.currencyCode,
    requireEmailVerification: row.requireEmailVerification ?? false,
    logoUrl: row.logoUrl ?? null,
    brandColor: row.brandColor ?? null,
    sessionTimeoutHours: row.sessionTimeoutHours ?? null,
    ipAllowlist: (row.ipAllowlist as string[] | null) ?? null,
    ssoConfig: (row.ssoConfig as Record<string, unknown> | null) ?? null,
    roleKey,
    canManageSettings: roleKey ? MANAGE_SETTINGS_ROLE_KEYS.has(roleKey) : false,
    rolePermissionsConfig: (row.rolePermissionsConfig as RolePermissionsConfig | null) ?? null,
    memberPermissionOverrides:
      (row.memberPermissionOverrides as MemberPermissionOverrides | null) ?? null,
    onboardingCompletedAt: row.onboardingCompletedAt ?? null,
  };
}

// React memoization is scoped to a server render, never shared across users or requests.
const getCachedOrganizationSettingsContext = cache(loadOrganizationSettingsContextForUser);

/** Shared tenant-access boundary used by workspace reads, mutations and server actions. */
export async function getOrganizationSettingsContextForUser(
  userId: string,
  options: { revalidate?: boolean } = {},
) {
  const scope = getWorkspaceScope();
  let context: OrganizationSettingsContext | null;
  if (scope) {
    if (scope.userId && scope.userId !== userId)
      throw DomainError.forbidden("Workspace actor mismatch.");
    scope.userId = userId;
    if (options.revalidate && scope.organization) {
      const previous = await scope.organization;
      if (previous)
        scope.organization = loadOrganizationSettingsContextForUser(
          userId,
          previous.organizationId,
        ).then((fresh) => {
          if (!fresh) throw DomainError.forbidden("Workspace access is unavailable.");
          return fresh;
        });
    }
    if (!scope.organization)
      scope.organization = (async () => {
        const expected =
          scope.expectedOrganizationId === null
            ? null
            : validateWorkspaceId(scope.expectedOrganizationId);
        if (scope.required && expected === null)
          throw workspaceConflict("WORKSPACE_CONTEXT_REQUIRED");
        if (scope.kind === "request" && expected !== null) {
          const active = await getActiveOrgIdFromCookie();
          if (active && active !== expected && active.length <= 256 && !/[\s,]/.test(active)) {
            // SSR may recover an invalid/revoked cookie by selecting a valid membership.
            // A valid changed selection rejects stale forms; an invalid selector has no authority.
            const selected = await loadOrganizationSettingsContextForUser(userId, active);
            if (selected) throw workspaceConflict();
          }
        }
        const selected = await loadOrganizationSettingsContextForUser(
          userId,
          expected ?? undefined,
        );
        if (expected !== null && !selected)
          throw DomainError.forbidden("Workspace access is unavailable.");
        return selected;
      })();
    context = await scope.organization;
  } else
    context = options.revalidate
      ? await loadOrganizationSettingsContextForUser(userId)
      : await getCachedOrganizationSettingsContext(userId);
  if (context?.ssoConfig?.enabled === true) {
    if (scope?.kind === "actor") {
      assertOrganizationSso(context, userId, scope.session ?? null);
      return context;
    }
    const { getServerSession } = await import("@/server/auth/session");
    assertOrganizationSso(context, userId, await getServerSession({ action: "authentication" }));
  }
  return context;
}

/** Authentication/enrollment only: never use this helper for workspace data operations. */
export async function getOrganizationContextForSsoEnrollment(userId: string) {
  const { getServerSession } = await import("@/server/auth/session");
  const current = await getServerSession({ action: "authentication", disableCookieCache: true });
  if (current?.user.id !== userId) throw DomainError.forbidden("Unauthorized SSO enrollment.");
  return loadOrganizationSettingsContextForUser(userId);
}

export type UserOrgOption = {
  id: string;
  name: string;
  roleKey: string | null;
  logoUrl: string | null;
};

export async function listOrganizationsForUser(userId: string): Promise<UserOrgOption[]> {
  const rows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      roleKey: roles.key,
      logoUrl: organizationSettings.logoUrl,
    })
    .from(organizationMemberships)
    .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
    .leftJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
    .leftJoin(roles, eq(organizationMemberships.roleId, roles.id))
    .where(
      and(
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, ACTIVE_MEMBERSHIP_STATUS),
        eq(organizations.isActive, true),
      ),
    )
    .orderBy(asc(organizationMemberships.createdAt));

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    roleKey: r.roleKey ?? null,
    logoUrl: r.logoUrl ?? null,
  }));
}

export async function getEmailVerificationPolicyForUserId(userId: string) {
  const memberships = await db
    .select({
      requireEmailVerification: organizationSettings.requireEmailVerification,
    })
    .from(organizationMemberships)
    .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
    .leftJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
    .where(
      and(
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, ACTIVE_MEMBERSHIP_STATUS),
        eq(organizations.isActive, true),
      ),
    );

  return memberships.some((membership) => membership.requireEmailVerification);
}

export async function getEmailVerificationPolicyForEmail(
  email: string,
): Promise<EmailVerificationPolicy> {
  const normalizedEmail = email.trim().toLowerCase();

  const matchedUsers = await db
    .select({
      userId: user.id,
      name: user.name,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      emailVerified: user.emailVerified,
    })
    .from(user)
    .where(eq(user.email, normalizedEmail))
    .limit(1);

  const firstRow = matchedUsers[0];

  if (!firstRow) {
    return {
      userId: null,
      name: "",
      createdAt: null,
      updatedAt: null,
      emailVerified: false,
      requireEmailVerification: false,
    };
  }

  const memberships = await db
    .select({
      requireEmailVerification: organizationSettings.requireEmailVerification,
    })
    .from(organizationMemberships)
    .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
    .leftJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
    .where(
      and(
        eq(organizationMemberships.userId, firstRow.userId),
        eq(organizationMemberships.status, ACTIVE_MEMBERSHIP_STATUS),
        eq(organizations.isActive, true),
      ),
    );

  return {
    userId: firstRow.userId,
    name: firstRow.name,
    createdAt: firstRow.createdAt,
    updatedAt: firstRow.updatedAt,
    emailVerified: firstRow.emailVerified,
    requireEmailVerification: memberships.some((membership) => membership.requireEmailVerification),
  };
}

export async function updateOrganizationSettingsForUser(
  userId: string,
  input: UpdateOrganizationSettingsInput,
) {
  const context = await getOrganizationSettingsContextForUser(userId);

  if (!context) {
    throw DomainError.forbidden("No active organization was found for this account.");
  }

  if (!context.canManageSettings) {
    throw DomainError.forbidden("Only organization admins can update these settings.");
  }

  const name = input.name.trim();
  const slug = slugify(input.slug || input.name);

  if (!name) {
    throw DomainError.validation("Organization name is required.");
  }

  if (!slug) {
    throw DomainError.validation("Enter a valid organization slug.");
  }

  const conflictingOrganization = await dbForTenant(context.organizationId)
    .select({
      id: organizations.id,
    })
    .from(organizations)
    .where(and(eq(organizations.slug, slug), ne(organizations.id, context.organizationId)))
    .limit(1);

  if (conflictingOrganization[0]) {
    throw DomainError.conflict("That organization slug is already in use.");
  }

  await dbForTenant(context.organizationId)
    .update(organizations)
    .set({
      name,
      slug,
      timezone: input.timezone.trim() || null,
      currencyCode: input.currencyCode.trim().toUpperCase() || null,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, context.organizationId));

  await dbForTenant(context.organizationId)
    .insert(organizationSettings)
    .values({
      id: createId(),
      organizationId: context.organizationId,
      requireEmailVerification: input.requireEmailVerification,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: organizationSettings.organizationId,
      set: {
        requireEmailVerification: input.requireEmailVerification,
        updatedAt: new Date(),
      },
    });

  writeAuditLog({
    organizationId: context.organizationId,
    actorUserId: userId,
    action: "organization.updated",
    entityType: "organization",
    entityId: context.organizationId,
    metadata: { name: input.name.trim() },
  }).catch((error: unknown) =>
    reportDiagnostic("error", "application.server.organization.settings", error),
  );
}

export async function updateOrganizationBrandingForUser(
  userId: string,
  input: { logoUrl?: string | null; brandColor?: string | null },
): Promise<{ logoUrl: string | null; brandColor: string | null }> {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) throw DomainError.forbidden("No active organization found.");
  if (!context.canManageSettings) throw DomainError.forbidden("Only admins can update branding.");

  const [saved] = await dbForTenant(context.organizationId)
    .insert(organizationSettings)
    .values({
      id: createId(),
      organizationId: context.organizationId,
      requireEmailVerification: context.requireEmailVerification,
      logoUrl: input.logoUrl ?? null,
      brandColor: input.brandColor ?? null,
    })
    .onConflictDoUpdate({
      target: organizationSettings.organizationId,
      set: {
        ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
        ...(input.brandColor !== undefined ? { brandColor: input.brandColor } : {}),
        updatedAt: new Date(),
      },
    })
    .returning({
      logoUrl: organizationSettings.logoUrl,
      brandColor: organizationSettings.brandColor,
    });

  writeAuditLog({
    organizationId: context.organizationId,
    actorUserId: userId,
    action: "organization.branding_updated",
    entityType: "organization",
    entityId: context.organizationId,
  }).catch((error: unknown) =>
    reportDiagnostic("error", "application.server.organization.settings", error),
  );

  return {
    logoUrl: saved?.logoUrl ?? null,
    brandColor: saved?.brandColor ?? null,
  };
}

export async function updateSsoConfigForUser(
  userId: string,
  ssoConfig: Record<string, unknown> | null,
) {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) throw DomainError.forbidden("No active organization found.");
  if (!context.canManageSettings)
    throw DomainError.forbidden("Only admins can update SSO settings.");
  const validatedConfig = ssoConfigSchema.nullable().parse(ssoConfig);
  if (validatedConfig?.discoveryUrl) parsePublicHttpsUrl(validatedConfig.discoveryUrl);

  await dbForTenant(context.organizationId)
    .insert(organizationSettings)
    .values({
      id: createId(),
      organizationId: context.organizationId,
      requireEmailVerification: context.requireEmailVerification,
      ssoConfig: validatedConfig,
    })
    .onConflictDoUpdate({
      target: organizationSettings.organizationId,
      set: { ssoConfig: validatedConfig, updatedAt: new Date() },
    });

  writeAuditLog({
    organizationId: context.organizationId,
    actorUserId: userId,
    action: "organization.sso_updated",
    entityType: "organization",
    entityId: context.organizationId,
  }).catch((error: unknown) =>
    reportDiagnostic("error", "application.server.organization.settings", error),
  );
}

export async function updateSecurityPoliciesForUser(
  userId: string,
  input: { sessionTimeoutHours?: number | null; ipAllowlist?: string[] | null },
) {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) throw DomainError.forbidden("No active organization found.");
  if (!context.canManageSettings)
    throw DomainError.forbidden("Only admins can update security policies.");

  await dbForTenant(context.organizationId)
    .insert(organizationSettings)
    .values({
      id: createId(),
      organizationId: context.organizationId,
      requireEmailVerification: context.requireEmailVerification,
      sessionTimeoutHours: input.sessionTimeoutHours ?? null,
      ipAllowlist: input.ipAllowlist ?? null,
    })
    .onConflictDoUpdate({
      target: organizationSettings.organizationId,
      set: {
        ...(input.sessionTimeoutHours !== undefined
          ? { sessionTimeoutHours: input.sessionTimeoutHours }
          : {}),
        ...(input.ipAllowlist !== undefined ? { ipAllowlist: input.ipAllowlist } : {}),
        updatedAt: new Date(),
      },
    });

  writeAuditLog({
    organizationId: context.organizationId,
    actorUserId: userId,
    action: "organization.security_updated",
    entityType: "organization",
    entityId: context.organizationId,
  }).catch((error: unknown) =>
    reportDiagnostic("error", "application.server.organization.settings", error),
  );
}

export async function completeOnboardingForUser(userId: string): Promise<void> {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) return;
  if (context.onboardingCompletedAt) return; // already done

  await dbForTenant(context.organizationId)
    .insert(organizationSettings)
    .values({
      id: createId(),
      organizationId: context.organizationId,
      requireEmailVerification: context.requireEmailVerification,
      onboardingCompletedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: organizationSettings.organizationId,
      set: { onboardingCompletedAt: new Date(), updatedAt: new Date() },
    });
}
