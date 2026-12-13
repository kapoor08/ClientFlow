import { redirect } from "next/navigation";
import { getServerSession } from "@/server/auth/session";
import { getSubscriptionContextForUser } from "@/server/subscription/context";
import { getPublicPlans } from "@/server/public/plans";
import { PlansPage } from "@/components/plans";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { WORKSPACE_META } from "@/config/workspace";
import { AuthenticatedQueryProvider } from "@/providers/QueryProvider";

export default async function PlansRoute() {
  const session = await getServerSession({ action: "onboarding" });

  if (!session?.user) {
    redirect("/auth/sign-in");
  }

  const sub = await getSubscriptionContextForUser(session.user.id);

  // Already has active (non-expired) subscription - send to app
  if (sub && sub.hasAccess && !sub.isTrialExpired) {
    redirect("/dashboard");
  }

  const isExpired = sub?.isTrialExpired ?? false;
  const plans = await getPublicPlans();

  const organization = await getOrganizationSettingsContextForUser(session.user.id);
  return (
    <>
      {organization && <meta name={WORKSPACE_META} content={organization.organizationId} />}
      <AuthenticatedQueryProvider
        identity={{
          userId: session.user.id,
          sessionId: session.session.id,
          organizationId: organization?.organizationId,
        }}
      >
        <PlansPage isExpired={isExpired} plans={plans} />
      </AuthenticatedQueryProvider>
    </>
  );
}
