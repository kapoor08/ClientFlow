import type { ReactNode } from "react";
import type { User } from "@/server/auth/auth";
import { getUserInitials } from "@/core/auth";
import SignOutButton from "@/components/auth/SignOutButton";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { TrialBanner } from "@/components/layout/app/TrialBanner";
import { DesktopAppBanner } from "@/components/desktop";
import { GlobalSearch } from "@/components/layout/search/GlobalSearch";
import AppSidebar from "./AppSidebar";
import { OrgSwitcher, type OrgOption } from "./OrgSwitcher";
import type { RolePermissionsConfig, MemberPermissionOverrides } from "@/config/role-permissions";
import { hexToHslString, isHexDark, generateBrandPalette } from "@/utils/color";

type AppShellProps = {
  children: ReactNode;
  user: User;
  planCode: string;
  daysLeftInTrial: number | null;
  roleKey?: string | null;
  orgName?: string | null;
  logoUrl?: string | null;
  brandColor?: string | null;
  orgs?: OrgOption[];
  activeOrgId?: string;
  rolePermissions?: RolePermissionsConfig | null;
  memberPermissionOverrides?: MemberPermissionOverrides | null;
};

const AppShell = ({
  children,
  user,
  planCode,
  daysLeftInTrial,
  roleKey,
  orgName,
  logoUrl,
  brandColor,
  orgs,
  activeOrgId,
  rolePermissions,
  memberPermissionOverrides,
}: AppShellProps) => {
  const isClient = roleKey === "client";

  // Compute brand color CSS override once on the server
  const brandHsl = brandColor ? hexToHslString(brandColor) : null;
  const brandPalette = brandColor ? generateBrandPalette(brandColor) : null;
  const foregroundHsl = brandColor && isHexDark(brandColor) ? "0 0% 100%" : "0 0% 0%";
  const brandStyle =
    brandHsl && brandPalette
      ? `:root {
        --primary: ${brandHsl};
        --primary-foreground: ${foregroundHsl};
        --ring: ${brandHsl};
        --sidebar-primary: ${brandHsl};
        --sidebar-primary-foreground: ${foregroundHsl};
        --sidebar-accent: ${brandPalette["100"]};
        --sidebar-accent-foreground: ${brandPalette["900"]};
        --sidebar-ring: ${brandHsl};
        --cf-brand-900: ${brandPalette["900"]};
        --cf-brand-700: ${brandPalette["700"]};
        --cf-brand-500: ${brandPalette["500"]};
        --cf-brand-300: ${brandPalette["300"]};
        --cf-brand-100: ${brandPalette["100"]};
      }`
      : null;

  return (
    <>
      {brandStyle && <style dangerouslySetInnerHTML={{ __html: brandStyle }} />}
      <div className="bg-background flex min-h-screen">
        {isClient ? (
          <AppSidebar
            mode="portal"
            logoUrl={logoUrl}
            brandColor={brandColor}
            orgName={orgName}
            rolePermissions={rolePermissions}
            memberPermissionOverrides={memberPermissionOverrides}
          />
        ) : (
          <AppSidebar
            mode="admin"
            planCode={planCode}
            roleKey={roleKey}
            logoUrl={logoUrl}
            orgName={orgName}
            brandColor={brandColor}
            rolePermissions={rolePermissions}
            memberPermissionOverrides={memberPermissionOverrides}
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          {daysLeftInTrial !== null && <TrialBanner daysLeft={daysLeftInTrial} />}
          <DesktopAppBanner />
          <header className="border-border bg-card/80 sticky top-0 z-40 flex h-16 items-center justify-between border-b px-6 backdrop-blur-lg">
            <div className="flex items-center gap-3">
              {orgs && orgs.length > 1 && activeOrgId && (
                <OrgSwitcher orgs={orgs} activeOrgId={activeOrgId} />
              )}
              <GlobalSearch userId={user.id} organizationId={activeOrgId} />
            </div>
            <div className="flex items-center gap-2">
              <NotificationBell />
              <div className="text-foreground flex items-center gap-3 rounded-lg px-2 py-1 text-sm font-medium">
                <div className="bg-primary text-primary-foreground flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold">
                  {getUserInitials(user.name, user.email)}
                </div>
                <div className="hidden text-left sm:block">
                  <p className="leading-none">{user.name || "ClientFlow User"}</p>
                  <p className="text-muted-foreground mt-1 text-xs">{user.email}</p>
                </div>
                <SignOutButton />
              </div>
            </div>
          </header>
          <main className="flex-1 p-6">{children}</main>
        </div>
      </div>
    </>
  );
};

export default AppShell;
