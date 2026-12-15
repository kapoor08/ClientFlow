import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { finishOnboardingAction } from "@/server/actions/onboarding";
import { WORKSPACE_META } from "@/config/workspace";
import { AuthenticatedQueryProvider } from "@/providers/QueryProvider";
import { AccountAccessControls } from "@/components/auth/AccountAccessControls";

export default async function OnboardingLayout({ children }: { children: ReactNode }) {
  const session = await getServerSession({ action: "onboarding" });
  if (!session?.user) redirect("/auth/sign-in");

  const ctx = await getOrganizationSettingsContextForUser(session.user.id);

  // Already completed - skip straight to the app
  if (ctx?.onboardingCompletedAt) redirect("/dashboard");

  return (
    <AuthenticatedQueryProvider
      identity={{
        userId: session.user.id,
        sessionId: session.session.id,
        organizationId: ctx?.organizationId,
      }}
    >
      <div className="bg-background min-h-screen">
        {ctx && <meta name={WORKSPACE_META} content={ctx.organizationId} />}
        {/* Top bar */}
        <header className="border-border bg-card flex h-16 items-center justify-between border-b px-6">
          <Link href="/" className="flex items-center gap-2">
            <Image
              src="/app-logo.png"
              alt="ClientFlow"
              width={120}
              height={26}
              className="h-auto w-auto"
              priority
            />
          </Link>
          {/* Skip marks onboarding complete so the user isn't looped back */}
          <form action={finishOnboardingAction}>
            <input type="hidden" name="_workspace" value={ctx?.organizationId ?? ""} />
            <button
              type="submit"
              className="text-muted-foreground hover:text-foreground cursor-pointer text-sm transition-colors"
            >
              Skip setup →
            </button>
          </form>
        </header>

        {/* Content */}
        <main className="mx-auto max-w-2xl px-6 py-12">
          <div className="mb-8">
            <AccountAccessControls
              email={session.user.email}
              workspaceName={ctx?.organizationName}
            />
          </div>
          {children}
        </main>
      </div>
    </AuthenticatedQueryProvider>
  );
}
