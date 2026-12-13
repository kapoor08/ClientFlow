import { redirect } from "next/navigation";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { CheckCircle2, FolderKanban, Users, CheckSquare, ArrowRight } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { finishOnboardingAction } from "@/server/actions/onboarding";

const quickLinks = [
  {
    icon: FolderKanban,
    label: "Create a Project",
    description: "Start tracking work for a client",
    href: "/projects/new",
  },
  {
    icon: Users,
    label: "Add a Client",
    description: "Bring your first client into ClientFlow",
    href: "/clients/new",
  },
  {
    icon: CheckSquare,
    label: "Create a Task",
    description: "Add your first task to a project",
    href: "/tasks",
  },
];

export default async function OnboardingCompletePage() {
  const session = await getServerSession({ action: "onboarding" });
  if (!session?.user) redirect("/auth/sign-in");

  const ctx = await getOrganizationSettingsContextForUser(session.user.id);
  const firstName = session.user.name?.split(" ")[0] ?? "there";

  return (
    <div className="text-center">
      {/* Step indicator */}
      <div className="mb-8 flex items-center justify-center gap-2">
        {[1, 2, 3].map((step) => (
          <div key={step} className="flex items-center gap-2">
            <div className="bg-primary text-primary-foreground flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                <path
                  d="M2 6l3 3 5-5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            {step < 3 && <div className="bg-primary/40 h-px w-8" />}
          </div>
        ))}
        <span className="text-muted-foreground ml-3 text-xs">Complete</span>
      </div>

      {/* Hero */}
      <div className="mb-10">
        <div className="mb-5 flex justify-center">
          <div className="bg-success/10 flex h-16 w-16 items-center justify-center rounded-2xl">
            <CheckCircle2 size={32} className="text-success" />
          </div>
        </div>
        <h1 className="font-display text-foreground text-3xl font-semibold">
          You&apos;re all set, {firstName}!
        </h1>
        <p className="text-muted-foreground mt-3 text-sm">
          {ctx?.organizationName
            ? `${ctx.organizationName} is ready to go.`
            : "Your workspace is ready."}{" "}
          Here are a few things to get started with.
        </p>
      </div>

      {/* Quick links */}
      <div className="mb-10 grid gap-3 text-left">
        {quickLinks.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="group rounded-card border-border bg-card shadow-cf-1 hover:border-primary/50 flex items-center gap-4 border px-5 py-4 transition-colors"
          >
            <div className="bg-primary/10 group-hover:bg-primary/15 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors">
              <item.icon size={18} className="text-primary" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-foreground text-sm font-semibold">{item.label}</p>
              <p className="text-muted-foreground text-xs">{item.description}</p>
            </div>
            <ArrowRight
              size={16}
              className="text-muted-foreground/0 group-hover:text-muted-foreground shrink-0 transition-colors"
            />
          </Link>
        ))}
      </div>

      {/* CTA */}
      <form action={finishOnboardingAction}>
        <input type="hidden" name="_workspace" value={ctx?.organizationId ?? ""} />
        <Button size="lg" type="submit" className="w-full cursor-pointer">
          Go to Dashboard <ArrowRight size={16} />
        </Button>
      </form>
    </div>
  );
}
