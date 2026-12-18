import { Suspense, type ReactNode } from "react";
import PublicHeader from "./PublicHeader";
import PublicShell from "./PublicShell";
import { getServerSession } from "@/server/auth/session";
import {
  getOrganizationRoleLabel,
  getOrganizationSettingsContextForUser,
  getWorkspaceHomeHrefForRole,
} from "@/server/organization-settings";

type PublicLayoutProps = {
  children: ReactNode;
};

async function ViewerHeader() {
  const session = await getServerSession({ action: "authentication" });
  const organizationContext = session?.user
    ? await getOrganizationSettingsContextForUser(session.user.id)
    : null;

  const viewer = session?.user
    ? {
        name: session.user.name || "ClientFlow User",
        email: session.user.email,
        roleLabel: session.user.isPlatformAdmin
          ? "Super Admin"
          : getOrganizationRoleLabel(organizationContext?.roleKey ?? null),
        dashboardHref: session.user.isPlatformAdmin
          ? "/admin"
          : getWorkspaceHomeHrefForRole(organizationContext?.roleKey ?? null),
      }
    : null;

  return <PublicHeader viewer={viewer} />;
}

const PublicLayout = ({ children }: PublicLayoutProps) => {
  return (
    <PublicShell
      header={
        <Suspense fallback={<PublicHeader />}>
          <ViewerHeader />
        </Suspense>
      }
    >
      {children}
    </PublicShell>
  );
};

export default PublicLayout;
