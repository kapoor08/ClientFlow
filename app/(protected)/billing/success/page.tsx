import { redirect } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SubscriptionActivator } from "@/components/billing";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";

export const metadata: Metadata = {
  title: "Payment Successful",
};

export default async function BillingSuccessPage() {
  const session = await getServerSession({ action: "billing" });
  if (!session?.user) redirect("/auth/sign-in");

  const ctx = await getOrganizationSettingsContextForUser(session.user.id);

  // First-time purchase - send to onboarding
  if (!ctx?.onboardingCompletedAt) {
    redirect("/onboarding");
  }

  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center px-4">
      <SubscriptionActivator />
      <div className="w-full max-w-md text-center">
        <div className="mb-6 flex justify-center">
          <div className="bg-success/10 flex h-20 w-20 items-center justify-center rounded-full">
            <CheckCircle2 className="text-success h-10 w-10" />
          </div>
        </div>

        <h1 className="font-display text-foreground text-2xl font-bold">Plan upgraded!</h1>
        <p className="text-muted-foreground mt-2">
          Your subscription is now active. All features on your plan are unlocked and ready to use.
        </p>

        <div className="border-border bg-card mt-8 space-y-3 rounded-xl border p-5 text-left">
          <p className="text-foreground text-sm font-medium">What happens next?</p>
          <ul className="text-muted-foreground space-y-2 text-sm">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="text-success mt-0.5 h-4 w-4 shrink-0" />
              Your plan is activated immediately
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="text-success mt-0.5 h-4 w-4 shrink-0" />A receipt will be
              sent to your email
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="text-success mt-0.5 h-4 w-4 shrink-0" />
              You can manage your billing anytime from the Billing page
            </li>
          </ul>
        </div>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <Button asChild>
            <Link href="/dashboard">
              Go to Dashboard
              <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/billing">View Billing</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
