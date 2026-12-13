import type { ReactNode } from "react";
import { headers } from "next/headers";
import landingStyles from "@/components/homepage/Landing.module.css";
import typography from "./PublicTypography.module.css";
import PublicHeader from "./PublicHeader";
import PublicFooter from "./PublicFooter";
import { getServerSession } from "@/server/auth/session";
import {
  getOrganizationRoleLabel,
  getOrganizationSettingsContextForUser,
  getWorkspaceHomeHrefForRole,
} from "@/server/organization-settings";

type PublicLayoutProps = {
  children: ReactNode;
};

const PublicLayout = async ({ children }: PublicLayoutProps) => {
  const home = (await headers()).get("x-pathname") === "/";
  const session = await getServerSession();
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

  return (
    <div
      className={`flex min-h-screen flex-col ${typography.publicPages} ${home ? landingStyles.shell : ""}`}
    >
      <PublicHeader viewer={viewer} home={home} />
      <main className={`flex-1 ${home ? "" : typography.editorial}`}>{children}</main>
      <PublicFooter home={home} />
    </div>
  );
};

export default PublicLayout;
