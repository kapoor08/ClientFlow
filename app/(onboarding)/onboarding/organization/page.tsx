import { redirect } from "next/navigation";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { OrganizationStepForm } from "@/components/forms/onboarding";
import { Building2 } from "lucide-react";

export default async function OnboardingOrganizationPage() {
  const session = await getServerSession({ action: "onboarding" });
  if (!session?.user) redirect("/auth/sign-in");

  const ctx = await getOrganizationSettingsContextForUser(session.user.id);

  return (
    <div>
      {/* Step indicator */}
      <div className="mb-8 flex items-center gap-2">
        {[1, 2, 3].map((step) => (
          <div key={step} className="flex items-center gap-2">
            <div
              className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${
                step === 1
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-muted-foreground"
              }`}
            >
              {step}
            </div>
            {step < 3 && <div className="bg-border h-px w-8" />}
          </div>
        ))}
        <span className="text-muted-foreground ml-3 text-xs">Step 1 of 3</span>
      </div>

      {/* Header */}
      <div className="mb-8">
        <div className="bg-primary/10 mb-3 flex h-11 w-11 items-center justify-center rounded-xl">
          <Building2 size={20} className="text-primary" />
        </div>
        <h1 className="font-display text-foreground text-2xl font-semibold">
          Set up your organization
        </h1>
        <p className="text-muted-foreground mt-2 text-sm">
          Tell us about your agency or team. You can always update this later in settings.
        </p>
      </div>

      {/* Form */}
      <OrganizationStepForm
        organizationId={ctx?.organizationId}
        defaultName={ctx?.organizationName ?? ""}
        defaultSlug={ctx?.organizationSlug ?? ""}
        defaultTimezone={ctx?.timezone ?? "UTC"}
        defaultCurrency={ctx?.currencyCode ?? "USD"}
      />
    </div>
  );
}
