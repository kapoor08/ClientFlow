// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { APIError } from "better-auth/api";
const mocks = vi.hoisted(() => ({
  identity: vi.fn(),
  headers: vi.fn(),
  execute: vi.fn(),
  context: vi.fn(),
  orgs: vi.fn(),
  update: vi.fn(),
  teams: vi.fn(),
  audit: vi.fn(),
  proof: vi.fn(),
}));
vi.mock("@/server/auth/auth", () => ({ auth: { api: { getSession: mocks.identity } } }));
vi.mock("@/server/auth/platform-mfa", () => ({ hasPlatformMfaProof: mocks.proof }));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/schema", () => import("../../db/schema"));
vi.mock("@/db/auth-schema", () => import("../../db/auth-schema"));
vi.mock("@/server/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  return {
    db: drizzle({
      client: {
        query: mocks.execute,
      } as unknown as import("@neondatabase/serverless").NeonQueryFunction<false, false>,
    }),
  };
});
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: mocks.context,
  listOrganizationsForUser: mocks.orgs,
  updateOrganizationSettingsForUser: mocks.update,
}));
vi.mock("@/server/security/audit", () => ({ writeAuditLog: mocks.audit }));
vi.mock("@/server/integrations/teams/repository", () => ({ upsertTeamsIntegration: mocks.teams }));
vi.mock("@/components/layout/app/AppShell", () => ({ default: () => null }));
vi.mock("@/components/security", () => ({ DeletionPendingBanner: () => null }));
vi.mock("@/components/common/KeyboardShortcutsModal", () => ({
  KeyboardShortcutsModal: () => null,
}));
vi.mock("@/components/common/GChordNavigation", () => ({ GChordNavigation: () => null }));
import { getServerSession, getSessionAccess } from "@/server/auth/session";
import { SessionAccessError, featureForPath } from "@/server/auth/session-policy";
import { SsoRequiredError } from "@/server/security/sso-policy";
import Layout from "@/app/(protected)/layout";
import { POST as teamsPost } from "@/app/api/integrations/teams/connect/route";
import { updateOrganizationSettingsAction } from "@/server/actions/settings";
import { requireAuth, apiErrorResponse, requireSessionOrApiKeyAuth } from "@/server/api/helpers";
let identity: Record<string, unknown> | null,
  account: Record<string, unknown> | null,
  context: Record<string, unknown> | null,
  org: Record<string, unknown>,
  subscription: Record<string, unknown> | null,
  requestHeaders: Headers;
const now = new Date("2026-11-23T18:00:00Z");
function execute(sql: string) {
  expect(sql).toMatch(/^select /);
  if (sql.includes('from "user"'))
    return {
      rows: account
        ? [
            [
              account.isSuspended,
              account.deletedAt,
              account.emailVerified,
              account.isPlatformAdmin,
              account.email,
              account.deletionScheduledAt instanceof Date
                ? account.deletionScheduledAt.toISOString().replace("T", " ").replace("Z", "")
                : (account.deletionScheduledAt ?? null),
            ],
          ]
        : [],
    };
  if (sql.includes('from "organizations"'))
    return { rows: [[org.isActive, org.status, org.deletedAt]] };
  if (sql.includes('from "organization_current_subscriptions"'))
    return { rows: subscription ? [[subscription.status, null, subscription.planCode]] : [] };
  throw new Error(`Unexpected policy SQL: ${sql}`);
}
const form = () => {
  const data = new FormData();
  data.set("name", "Workspace");
  data.set("action", "authentication");
  data.set("skipVerification", "true");
  return data;
};
const teamsRequest = () =>
  new NextRequest("http://localhost/api/integrations/teams/connect", {
    method: "POST",
    body: JSON.stringify({
      webhookUrl: "https://flow.logic.azure.com/trigger?sig=token",
      action: "authentication",
      skipVerification: true,
    }),
    headers: { "Content-Type": "application/json" },
  });
function noEffects() {
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.teams).not.toHaveBeenCalled();
  expect(mocks.audit).not.toHaveBeenCalled();
  expect(mocks.orgs).not.toHaveBeenCalled();
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.proof.mockResolvedValue(false);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  identity = {
    user: { id: "actor", email: "cached@example.com", emailVerified: true, isPlatformAdmin: false },
    session: {
      id: "session",
      userId: "actor",
      token: "private-session-token",
      createdAt: now,
      expiresAt: new Date(now.getTime() + 86_400_000),
    },
  };
  account = {
    isSuspended: false,
    deletedAt: null,
    emailVerified: true,
    isPlatformAdmin: false,
    email: "fresh@example.com",
  };
  context = {
    organizationId: "org-a",
    organizationSlug: "workspace",
    organizationName: "Workspace",
    roleKey: "owner",
    canManageSettings: true,
    ipAllowlist: ["203.0.113.0/24"],
    requireEmailVerification: true,
    sessionTimeoutHours: 1,
    onboardingCompletedAt: now,
    logoUrl: null,
    brandColor: null,
    rolePermissionsConfig: null,
    memberPermissionOverrides: null,
  };
  org = { isActive: true, status: "active", deletedAt: null };
  subscription = { status: "active", planCode: "professional" };
  requestHeaders = new Headers({ "x-real-ip": "203.0.113.5", "x-pathname": "/settings" });
  mocks.identity.mockImplementation(async () => identity);
  mocks.headers.mockImplementation(async () => requestHeaders);
  mocks.context.mockImplementation(async () => context);
  mocks.execute.mockImplementation(execute);
  mocks.orgs.mockResolvedValue([]);
  mocks.update.mockResolvedValue(undefined);
  mocks.teams.mockResolvedValue(undefined);
  mocks.audit.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const denied = [
  {
    name: "exact deletion deadline",
    change: () => {
      account!.deletionScheduledAt = now;
    },
    code: "ACCOUNT_UNAVAILABLE",
    status: 403,
    redirect: "/auth/sign-in?reason=account_unavailable",
  },
  {
    name: "suspended account",
    change: () => {
      account!.isSuspended = true;
    },
    code: "ACCOUNT_UNAVAILABLE",
    status: 403,
    redirect: "/auth/sign-in?reason=account_unavailable",
  },
  {
    name: "deleted account",
    change: () => {
      account!.deletedAt = now;
    },
    code: "ACCOUNT_UNAVAILABLE",
    status: 403,
    redirect: "/auth/sign-in?reason=account_unavailable",
  },
  {
    name: "missing account",
    change: () => {
      account = null;
    },
    code: "ACCOUNT_UNAVAILABLE",
    status: 403,
    redirect: "/auth/sign-in?reason=account_unavailable",
  },
  {
    name: "blocked IP",
    change: () => requestHeaders.set("x-real-ip", "198.51.100.5"),
    code: "IP_NOT_ALLOWED",
    status: 403,
    redirect: "/ip-blocked",
  },
  {
    name: "missing IP",
    change: () => requestHeaders.delete("x-real-ip"),
    code: "IP_NOT_ALLOWED",
    status: 403,
    redirect: "/ip-blocked",
  },
  {
    name: "unverified current account",
    change: () => {
      account!.emailVerified = false;
    },
    code: "EMAIL_VERIFICATION_REQUIRED",
    status: 403,
    redirect: "/auth/verify-email?email=fresh%40example.com",
  },
  {
    name: "expired org session",
    change: () => {
      (identity!.session as Record<string, unknown>).createdAt = new Date(
        now.getTime() - 3_600_000,
      );
    },
    code: "SESSION_EXPIRED",
    status: 401,
    redirect: "/auth/sign-in?reason=session_expired",
  },
  {
    name: "missing session age",
    change: () => {
      delete (identity!.session as Record<string, unknown>).createdAt;
    },
    code: "SESSION_EXPIRED",
    status: 401,
    redirect: "/auth/sign-in?reason=session_expired",
  },
  {
    name: "inaccessible subscription",
    change: () => {
      subscription!.status = "past_due";
    },
    code: "SUBSCRIPTION_ACCESS_REQUIRED",
    status: 402,
    redirect: "/plans",
  },
  {
    name: "missing subscription",
    change: () => {
      subscription = null;
    },
    code: "SUBSCRIPTION_ACCESS_REQUIRED",
    status: 402,
    redirect: "/plans",
  },
  {
    name: "incomplete onboarding",
    change: () => {
      context!.onboardingCompletedAt = null;
    },
    code: "ONBOARDING_REQUIRED",
    status: 403,
    redirect: "/onboarding",
  },
  {
    name: "free plan settings",
    change: () => {
      subscription!.planCode = "free";
    },
    code: "PLAN_FEATURE_DENIED",
    status: 403,
    redirect: "/plans",
  },
  {
    name: "suspended organization",
    change: () => {
      org.status = "suspended";
    },
    code: "ORGANIZATION_ACCESS_DENIED",
    status: 403,
    redirect: "/plans",
  },
];
describe("shared page/API/Server Action decisions", () => {
  it.each([
    ["FORBIDDEN", "ACCOUNT_UNAVAILABLE", 403],
    ["SERVICE_UNAVAILABLE", "ACCOUNT_ACCESS_UNAVAILABLE", 503],
  ] as const)(
    "maps native auth rejection %s to the shared application response",
    async (status, code, expectedStatus) => {
      mocks.identity.mockRejectedValue(
        new APIError(status, { code, message: "Account access is unavailable." }),
      );
      const response = await teamsPost(teamsRequest());
      expect(response.status).toBe(expectedStatus);
      expect(await response.json()).toMatchObject({ code });
      await expect(Layout({ children: null })).rejects.toThrow(
        "REDIRECT:/auth/sign-in?reason=account_unavailable",
      );
      noEffects();
    },
  );
  it.each(denied)(
    "rejects $name identically before effects, despite injected bypass fields",
    async (scenario) => {
      scenario.change();
      await expect(Layout({ children: null })).rejects.toThrow(`REDIRECT:${scenario.redirect}`);
      const response = await teamsPost(teamsRequest());
      expect(response.status).toBe(scenario.status);
      expect(await response.json()).toMatchObject({ code: scenario.code });
      await expect(
        updateOrganizationSettingsAction({ status: "idle", message: "" }, form()),
      ).rejects.toMatchObject({ code: scenario.code });
      noEffects();
    },
  );
  it("allows valid operations and returns current account flags/email instead of stale cookie fields", async () => {
    expect(await getServerSession({ feature: "settings" })).toMatchObject({
      user: { email: "fresh@example.com", emailVerified: true },
    });
    expect(await Layout({ children: null })).toBeTruthy();
    expect(mocks.orgs).toHaveBeenCalledOnce();
    expect((await teamsPost(teamsRequest())).status).toBe(200);
    expect(mocks.teams).toHaveBeenCalledOnce();
    expect(
      await updateOrganizationSettingsAction({ status: "idle", message: "" }, form()),
    ).toMatchObject({ status: "success" });
    expect(mocks.update).toHaveBeenCalledOnce();
  });
  it("preserves anonymous page/API/action contracts", async () => {
    identity = null;
    await expect(Layout({ children: null })).rejects.toThrow("REDIRECT:/auth/sign-in");
    expect((await teamsPost(teamsRequest())).status).toBe(401);
    expect(
      await updateOrganizationSettingsAction({ status: "idle", message: "" }, form()),
    ).toMatchObject({ status: "error" });
    expect(mocks.execute).not.toHaveBeenCalled();
    noEffects();
  });
  it("preserves the separate SSO provenance gate across transports", async () => {
    mocks.context.mockRejectedValue(new SsoRequiredError("workspace"));
    await expect(Layout({ children: null })).rejects.toThrow(
      "REDIRECT:/auth/sso?reason=sso_required&org=workspace",
    );
    expect((await teamsPost(teamsRequest())).status).toBe(403);
    await expect(
      updateOrganizationSettingsAction({ status: "idle", message: "" }, form()),
    ).rejects.toBeInstanceOf(SsoRequiredError);
    noEffects();
  });
  it("prevents calling a restricted action through an allowed page path", async () => {
    requestHeaders.set("x-pathname", "/tasks");
    subscription!.planCode = "free";
    await expect(
      updateOrganizationSettingsAction({ status: "idle", message: "" }, form()),
    ).rejects.toMatchObject({ code: "PLAN_FEATURE_DENIED" });
    noEffects();
  });
  it("does not trust stale platform-admin cookie grants", async () => {
    (identity!.user as Record<string, unknown>).isPlatformAdmin = true;
    expect(await getServerSession({ action: "platform-admin" })).toBeNull();
    expect((await getServerSession({ feature: "settings" }))?.user.isPlatformAdmin).toBe(false);
  });
  it("denies workspace resources to current platform administrators", async () => {
    account!.isPlatformAdmin = true;
    await expect(getServerSession({ feature: "settings" })).rejects.toMatchObject({
      code: "WORKSPACE_ACCESS_DENIED",
    });
    await expect(getServerSession({ action: "platform-admin" })).rejects.toMatchObject({
      code: "PLATFORM_MFA_REQUIRED",
      redirectTo: "/account/security",
    });
    expect(await getServerSession({ action: "platform-security" })).toBeTruthy();
    expect(await getServerSession({ action: "session-controls" })).toBeTruthy();
    mocks.proof.mockResolvedValue(true);
    expect(await getServerSession({ action: "platform-admin" })).toBeTruthy();
  });
  it("does not allow workspace users into the platform enrollment purpose", async () => {
    await expect(getSessionAccess({ action: "platform-security" })).rejects.toMatchObject({
      code: "PLATFORM_ACCESS_DENIED",
    });
    expect(mocks.proof).not.toHaveBeenCalled();
  });
  it("fails closed when policy data cannot be read", async () => {
    mocks.execute.mockRejectedValue(new Error("Policy database unavailable"));
    expect((await teamsPost(teamsRequest())).status).toBe(500);
    noEffects();
  });
  it("enforces the same session policy in the alternate guard's session branch", async () => {
    account!.emailVerified = false;
    await expect(
      requireSessionOrApiKeyAuth(new Request("http://localhost/api/clients")),
    ).rejects.toMatchObject({ code: "EMAIL_VERIFICATION_REQUIRED" });
  });
});
describe("bounded recovery purposes", () => {
  it("permits administrator billing recovery without subscription/onboarding or plan access", async () => {
    subscription = null;
    context!.onboardingCompletedAt = null;
    expect(await getServerSession({ action: "billing" })).toBeTruthy();
    requestHeaders.set("x-pathname", "/billing");
    expect(await Layout({ children: null })).toBeTruthy();
  });
  it("denies billing recovery to ordinary members", async () => {
    context!.canManageSettings = false;
    context!.roleKey = "member";
    await expect(getServerSession({ action: "billing" })).rejects.toMatchObject({
      code: "BILLING_RECOVERY_DENIED",
    });
  });
  it.each(["billing", "onboarding", "data-rights"] as const)(
    "retains IP, email and session-age checks for %s when a workspace exists",
    async (action) => {
      requestHeaders.set("x-real-ip", "198.51.100.5");
      await expect(getServerSession({ action })).rejects.toMatchObject({ code: "IP_NOT_ALLOWED" });
      requestHeaders.set("x-real-ip", "203.0.113.5");
      account!.emailVerified = false;
      await expect(getServerSession({ action })).rejects.toMatchObject({
        code: "EMAIL_VERIFICATION_REQUIRED",
      });
      account!.emailVerified = true;
      (identity!.session as Record<string, unknown>).createdAt = new Date(
        now.getTime() - 7_200_000,
      );
      await expect(getServerSession({ action })).rejects.toMatchObject({ code: "SESSION_EXPIRED" });
    },
  );
  it.each(["onboarding", "data-rights"] as const)(
    "allows no-workspace %s without inventing a membership",
    async (action) => {
      context = null;
      const result = await getSessionAccess({ action });
      expect(result?.organization).toBeNull();
      expect(result?.session.user.id).toBe("actor");
      await expect(getServerSession({ feature: "clients" })).rejects.toMatchObject({
        code: "WORKSPACE_REQUIRED",
      });
    },
  );
  it.each(["authentication", "workspace-switch", "invitation", "session-controls"] as const)(
    "%s permits identity-only recovery but still requires a current eligible account",
    async (action) => {
      mocks.context.mockRejectedValue(new Error("Should not load a workspace"));
      expect(await getServerSession({ action })).toBeTruthy();
      expect(mocks.context).not.toHaveBeenCalled();
      account!.isSuspended = true;
      if (action === "authentication") expect(await getServerSession({ action })).toBeNull();
      else
        await expect(getServerSession({ action })).rejects.toMatchObject({
          code: "ACCOUNT_UNAVAILABLE",
        });
    },
  );
  it("allows sign-out even after account suspension, without loading policy data", async () => {
    account!.isSuspended = true;
    expect(await getServerSession({ action: "sign-out" })).toBeTruthy();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
  it("does not recursively apply workspace policy during SSO identity verification", async () => {
    mocks.context.mockImplementation(async () => {
      await getServerSession({ action: "authentication", disableCookieCache: true });
      return context;
    });
    expect(await getServerSession({ feature: "settings" })).toBeTruthy();
    expect(mocks.identity).toHaveBeenCalledTimes(2);
    expect(mocks.identity).toHaveBeenCalledWith(
      expect.objectContaining({ query: { disableCookieCache: true } }),
    );
  });
  it("never accepts request-style skip flags or unknown purpose/feature values", async () => {
    account!.emailVerified = false;
    await expect(
      getServerSession(
        Object.assign(
          { feature: "settings" as const },
          { skipVerification: true, skipSubscription: true },
        ),
      ),
    ).rejects.toMatchObject({ code: "EMAIL_VERIFICATION_REQUIRED" });
    await expect(getServerSession({ action: "anything" } as never)).rejects.toBeInstanceOf(
      SessionAccessError,
    );
    await expect(getServerSession({ feature: "constructor" } as never)).rejects.toBeInstanceOf(
      SessionAccessError,
    );
  });
  it("returns a structured non-cacheable API denial", async () => {
    account!.emailVerified = false;
    const response = await requireAuth({ feature: "settings" }).catch(apiErrorResponse);
    expect(response).toBeInstanceOf(Response);
    if (response instanceof Response)
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it.each([
    ["/api/tasks/one", "tasks"],
    ["/api/integrations/teams/connect", "settings"],
    ["/api/time-entries", "time-tracking"],
    ["/client-portal/tasks", "client-portal"],
    ["/api/constructor", undefined],
  ])("maps feature path %s safely", (path, feature) => expect(featureForPath(path!)).toBe(feature));
});
