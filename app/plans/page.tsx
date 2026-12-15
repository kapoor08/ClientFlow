import { redirect } from "next/navigation";
import { getServerSession } from "@/server/auth/session";
import { getSubscriptionContextForUser } from "@/server/subscription/context";
import { getPublicPlans } from "@/server/public/plans";
import { PlansPage } from "@/components/plans";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { WORKSPACE_META } from "@/config/workspace";
import { AuthenticatedQueryProvider } from "@/providers/QueryProvider";
import { getBillingRecovery } from "@/server/subscription/recovery";

export default async function PlansRoute() {
  const session = await getServerSession({ action: "onboarding" });

  if (!session?.user) {
    redirect("/auth/sign-in");
  }

  const sub = await getSubscriptionContextForUser(session.user.id);

  // Use the shared access decision, including provider-authoritative paid trial status.
  if (sub?.hasAccess) {
    redirect("/dashboard");
  }

  const plans = await getPublicPlans();

  const organization = await getOrganizationSettingsContextForUser(session.user.id);
  if (!organization) redirect("/onboarding");
  const recovery = await getBillingRecovery(organization.organizationId);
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
        <PlansPage
          account={{ email: session.user.email, workspaceName: organization.organizationName }}
          recovery={recovery}
          canManageBilling={organization.canManageSettings}
          plans={plans.filter((plan) => plan.code !== "free")}
        />
      </AuthenticatedQueryProvider>
    </>
  );
}
