import { redirect } from "next/navigation";
import { headers } from "next/headers";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import AppShell from "@/components/layout/app/AppShell";
import { DeletionPendingBanner } from "@/components/security";
import { KeyboardShortcutsModal } from "@/components/common/KeyboardShortcutsModal";
import { GChordNavigation } from "@/components/common/GChordNavigation";
import { getSessionAccess } from "@/server/auth/session";
import { SessionAccessError } from "@/server/auth/session-policy";
import { listOrganizationsForUser } from "@/server/organization-settings";
import { SsoRequiredError } from "@/server/security/sso-policy";
import { WORKSPACE_META } from "@/config/workspace";
import { WorkspaceBoundary } from "@/components/security/WorkspaceBoundary";
import { AuthenticatedQueryProvider } from "@/providers/QueryProvider";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false, nocache: true } };

export default async function ProtectedLayout({ children }: { children: ReactNode }) {
  const pathname = (await headers()).get("x-pathname") ?? "";
  let access;
  try {
    access = await getSessionAccess({
      action: /^\/billing(?:\/|$)/.test(pathname) ? "billing" : "workspace",
    });
  } catch (error) {
    if (error instanceof SessionAccessError) redirect(error.redirectTo);
    if (error instanceof SsoRequiredError) redirect(error.signInUrl);
    throw error;
  }
  if (!access) redirect("/auth/sign-in");
  const { session, organization: orgCtx, subscription: sub } = access;
  if (!orgCtx) redirect("/onboarding");
  const orgs = await listOrganizationsForUser(session.user.id);
  return (
    <>
      <meta name={WORKSPACE_META} content={orgCtx.organizationId} />
      <WorkspaceBoundary organizationId={orgCtx.organizationId}>
        <AuthenticatedQueryProvider
          identity={{
            userId: session.user.id,
            sessionId: session.session.id,
            organizationId: orgCtx.organizationId,
          }}
        >
          <DeletionPendingBanner />
          <KeyboardShortcutsModal />
          <GChordNavigation />
          <AppShell
            user={session.user}
            planCode={sub?.planCode ?? "free"}
            daysLeftInTrial={sub?.isTrialing ? (sub.daysLeftInTrial ?? 0) : null}
            roleKey={orgCtx.roleKey}
            orgName={orgCtx.organizationName}
            logoUrl={orgCtx.logoUrl}
            brandColor={orgCtx.brandColor}
            orgs={orgs}
            activeOrgId={orgCtx.organizationId}
            rolePermissions={orgCtx.rolePermissionsConfig}
            memberPermissionOverrides={orgCtx.memberPermissionOverrides}
          >
            {children}
          </AppShell>
        </AuthenticatedQueryProvider>
      </WorkspaceBoundary>
    </>
  );
}
