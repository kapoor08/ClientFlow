import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import { organizations } from "@/db/schema";
import type { Session } from "./auth";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { getSubscriptionAccessForOrganization } from "@/server/subscription/access";
import { getClientIp, isIpAllowed } from "@/server/security/ip-allowlist";
import { canAccessHref } from "@/config/plan-limits";
import { isAccountEligible } from "./account-eligibility";
import { hasPlatformMfaProof } from "./platform-mfa";

export const FEATURE_PATHS = {
  dashboard: "/dashboard",
  clients: "/clients",
  projects: "/projects",
  tasks: "/tasks",
  files: "/files",
  invoices: "/invoices",
  teams: "/teams",
  settings: "/settings",
  analytics: "/analytics",
  notifications: "/notifications",
  "activity-logs": "/activity-logs",
  "time-tracking": "/time-tracking",
  "client-portal": "/client-portal",
  billing: "/billing",
  "org-security": "/org-security",
  developer: "/developer",
} as const;
export type WorkspaceFeature = keyof typeof FEATURE_PATHS;
export type SessionAction =
  | "workspace"
  | "billing"
  | "onboarding"
  | "data-rights"
  | "session-controls"
  | "workspace-switch"
  | "invitation"
  | "authentication"
  | "platform-admin"
  | "platform-security"
  | "sign-out";
export type SessionPolicyOptions = { action?: SessionAction; feature?: WorkspaceFeature };
const actions = new Set<SessionAction>([
  "workspace",
  "billing",
  "onboarding",
  "data-rights",
  "session-controls",
  "workspace-switch",
  "invitation",
  "authentication",
  "platform-admin",
  "platform-security",
  "sign-out",
]);

export class SessionAccessError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly redirectTo: string,
    message: string,
  ) {
    super(message);
    this.name = "SessionAccessError";
  }
}

/** x-pathname is overwritten from request.nextUrl.pathname by this repository's middleware. */
export function featureForPath(path: string): WorkspaceFeature | undefined {
  const root = path.replace(/^\/api\//, "/").split("/")[1];
  const aliases: Record<string, WorkspaceFeature> = {
    "task-columns": "tasks",
    "time-entries": "time-tracking",
    "api-keys": "settings",
    "role-permissions": "settings",
    invitations: "teams",
    team: "teams",
    integrations: "settings",
    "project-templates": "projects",
    support: "client-portal",
    security: "settings",
    org: "settings",
    exports: "files",
  };
  return Object.hasOwn(FEATURE_PATHS, root)
    ? (root as WorkspaceFeature)
    : Object.hasOwn(aliases, root)
      ? aliases[root]
      : undefined;
}

export async function evaluateSessionPolicy(
  session: Session,
  requestHeaders: Headers,
  options: SessionPolicyOptions = {},
) {
  const action = options.action ?? "workspace";
  if (
    !actions.has(action) ||
    (options.feature !== undefined && !Object.hasOwn(FEATURE_PATHS, options.feature))
  )
    throw new SessionAccessError(
      "INVALID_SESSION_ACTION",
      403,
      "/dashboard",
      "Invalid session access policy.",
    );
  if (action === "sign-out") return { session, organization: null, subscription: null };
  const [account] = await db
    .select({
      isSuspended: user.isSuspended,
      deletedAt: user.deletedAt,
      emailVerified: user.emailVerified,
      isPlatformAdmin: user.isPlatformAdmin,
      email: user.email,
      deletionScheduledAt: user.deletionScheduledAt,
    })
    .from(user)
    .where(eq(user.id, session.user.id))
    .limit(1);
  if (!isAccountEligible(account))
    throw new SessionAccessError(
      "ACCOUNT_UNAVAILABLE",
      403,
      "/auth/sign-in?reason=account_unavailable",
      "Account access is unavailable.",
    );
  const current = {
    ...session,
    user: {
      ...session.user,
      email: account.email,
      emailVerified: account.emailVerified,
      isPlatformAdmin: account.isPlatformAdmin,
    },
  };
  if (["authentication", "session-controls", "workspace-switch", "invitation"].includes(action))
    return { session: current, organization: null, subscription: null };
  if (action === "platform-admin" || action === "platform-security") {
    if (account.isPlatformAdmin !== true)
      throw new SessionAccessError(
        "PLATFORM_ACCESS_DENIED",
        403,
        "/dashboard",
        "Platform administrator access is required.",
      );
    if (action === "platform-admin" && !(await hasPlatformMfaProof(current)))
      throw new SessionAccessError(
        "PLATFORM_MFA_REQUIRED",
        403,
        "/account/security",
        "Verify multi-factor authentication before accessing platform administration.",
      );
    return { session: current, organization: null, subscription: null };
  }
  if (account.isPlatformAdmin === true)
    throw new SessionAccessError(
      "WORKSPACE_ACCESS_DENIED",
      403,
      "/admin",
      "Use the platform administrator interface.",
    );
  const organization = await getOrganizationSettingsContextForUser(current.user.id);
  if (!organization) {
    if (action === "onboarding" || action === "data-rights")
      return { session: current, organization: null, subscription: null };
    throw new SessionAccessError(
      "WORKSPACE_REQUIRED",
      403,
      "/onboarding",
      "An active workspace membership is required.",
    );
  }
  const [org] = await db
    .select({
      isActive: organizations.isActive,
      status: organizations.status,
      deletedAt: organizations.deletedAt,
    })
    .from(organizations)
    .where(eq(organizations.id, organization.organizationId))
    .limit(1);
  if (!org || org.isActive !== true || org.status !== "active" || org.deletedAt !== null)
    throw new SessionAccessError(
      "ORGANIZATION_ACCESS_DENIED",
      403,
      "/plans",
      "Organization access is unavailable.",
    );
  if (!isIpAllowed(getClientIp(requestHeaders), organization.ipAllowlist))
    throw new SessionAccessError(
      "IP_NOT_ALLOWED",
      403,
      "/ip-blocked",
      "Access denied from this IP address.",
    );
  if (organization.requireEmailVerification && account.emailVerified !== true)
    throw new SessionAccessError(
      "EMAIL_VERIFICATION_REQUIRED",
      403,
      `/auth/verify-email?email=${encodeURIComponent(current.user.email)}`,
      "Verify your email before accessing this workspace.",
    );
  if (organization.sessionTimeoutHours !== null) {
    const hours = organization.sessionTimeoutHours;
    const created = new Date(current.session?.createdAt ?? Number.NaN).getTime();
    if (
      typeof hours !== "number" ||
      !Number.isFinite(hours) ||
      hours <= 0 ||
      !Number.isFinite(created) ||
      Date.now() - created >= hours * 3_600_000
    )
      throw new SessionAccessError(
        "SESSION_EXPIRED",
        401,
        "/auth/sign-in?reason=session_expired",
        "Your workspace session has expired. Sign in again.",
      );
  }
  if (action === "billing" && organization.canManageSettings !== true)
    throw new SessionAccessError(
      "BILLING_RECOVERY_DENIED",
      403,
      "/dashboard",
      "Workspace administrators manage billing recovery.",
    );
  const subscription = await getSubscriptionAccessForOrganization(organization.organizationId);
  if (action === "workspace") {
    if (!subscription?.hasAccess)
      throw new SessionAccessError(
        "SUBSCRIPTION_ACCESS_REQUIRED",
        402,
        "/plans",
        "An accessible subscription is required.",
      );
    if (!organization.onboardingCompletedAt && organization.roleKey !== "client")
      throw new SessionAccessError(
        "ONBOARDING_REQUIRED",
        403,
        "/onboarding",
        "Complete workspace onboarding first.",
      );
    const feature = options.feature ?? featureForPath(requestHeaders.get("x-pathname") ?? "");
    if (
      organization.roleKey !== "client" &&
      (!feature || !canAccessHref(subscription.planCode, FEATURE_PATHS[feature]))
    )
      throw new SessionAccessError(
        "PLAN_FEATURE_DENIED",
        403,
        "/plans",
        "This feature is unavailable on the current plan.",
      );
  }
  return { session: current, organization, subscription };
}
