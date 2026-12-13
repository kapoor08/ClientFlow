import "server-only";

import type { GenericEndpointContext } from "@better-auth/core";
import { APIError } from "better-auth/api";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import { organizationMemberships, organizations, organizationSettings } from "@/db/schema";
import { ACTIVE_ORG_COOKIE } from "@/server/auth/active-org";
import { getClientIp, isIpAllowed } from "@/server/security/ip-allowlist";

export type SignInWorkspace = {
  organizationId: string;
  ipAllowlist: string[] | null;
  isPlatformAdmin: boolean;
};

async function loadSignInWorkspaces(userId: string): Promise<SignInWorkspace[]> {
  // No session or SSO guard here: this runs after identity verification but
  // before the session exists. Only active memberships of this user qualify.
  return db
    .select({
      organizationId: organizations.id,
      ipAllowlist: organizationSettings.ipAllowlist,
      isPlatformAdmin: user.isPlatformAdmin,
    })
    .from(organizationMemberships)
    .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
    .innerJoin(user, eq(organizationMemberships.userId, user.id))
    .leftJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
    .where(
      and(
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.status, "active"),
        eq(organizations.isActive, true),
      ),
    )
    .orderBy(asc(organizationMemberships.createdAt));
}

/** Shared by every Better Auth session creation, including MFA completion. */
export function createSessionIpGuard(loadWorkspaces = loadSignInWorkspaces) {
  return async (
    session: { userId: string; ssoOrganizationId?: unknown },
    ctx: GenericEndpointContext | null,
  ): Promise<void> => {
    if (!ctx) {
      throw new APIError("FORBIDDEN", { message: "A sign-in request is required." });
    }
    let workspaces: SignInWorkspace[];
    try {
      workspaces = await loadWorkspaces(session.userId);
    } catch {
      throw new APIError("SERVICE_UNAVAILABLE", {
        message: "Unable to verify workspace access. Please try again shortly.",
      });
    }
    // Platform admins enter /admin; new accounts without a workspace enter onboarding.
    if (workspaces.some((workspace) => workspace.isPlatformAdmin)) return;
    const scopedOrg =
      typeof session.ssoOrganizationId === "string" ? session.ssoOrganizationId : null;
    if (!workspaces.length && !scopedOrg) return;

    const ip = getClientIp(ctx.headers ?? ctx.request?.headers ?? new Headers());
    const preferredOrg = scopedOrg ?? ctx.getCookie(ACTIVE_ORG_COOKIE);
    const preferred = workspaces.find((workspace) => workspace.organizationId === preferredOrg);
    // An SSO session is scoped to one verified organization; never substitute another.
    const eligible = scopedOrg
      ? preferred && isIpAllowed(ip, preferred.ipAllowlist)
        ? preferred
        : undefined
      : preferred && isIpAllowed(ip, preferred.ipAllowlist)
        ? preferred
        : workspaces.find((workspace) => isIpAllowed(ip, workspace.ipAllowlist));
    if (!eligible) {
      throw new APIError("FORBIDDEN", {
        code: "IP_NOT_ALLOWED",
        message:
          "Sign-in is not allowed from this IP address. Contact your workspace administrator.",
      });
    }
    if (eligible.organizationId !== ctx.getCookie(ACTIVE_ORG_COOKIE)) {
      ctx.setCookie(ACTIVE_ORG_COOKIE, eligible.organizationId, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
      });
    }
  };
}
