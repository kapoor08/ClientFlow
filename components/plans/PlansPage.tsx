"use client";

import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import type { PublicPlan } from "@/server/public/plans";

type Props = {
  isExpired: boolean;
  plans: PublicPlan[];
};

function formatPrice(plan: PublicPlan): { label: string; period: string } {
  if (plan.monthlyPriceCents == null) return { label: "Custom", period: "" };
  const dollars = Math.round(plan.monthlyPriceCents / 100);
  return { label: `$${dollars}`, period: "/mo" };
}

function planCta(plan: PublicPlan): string {
  if (plan.code === "enterprise" || plan.monthlyPriceCents == null) return "Contact Sales";
  return "Start Free Trial";
}

export default function PlansPage({ isExpired, plans }: Props) {
  const router = useRouter();
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const [skipping, setSkipping] = useState(false);

  async function handleSelectPlan(planCode: string) {
    if (planCode === "enterprise") {
      window.location.assign("mailto:sales@clientflow.io");
      return;
    }
    setLoadingPlan(planCode);
    try {
      const res = await workspaceFetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error((data as { error?: string }).error ?? "Failed to start checkout.");
        return;
      }
      if (data.url) {
        window.location.assign(data.url);
      } else {
        toast.error("Checkout did not return a session URL.");
      }
    } catch {
      toast.error("Failed to start checkout.");
    } finally {
      setLoadingPlan(null);
    }
  }

  async function handleSkip() {
    setSkipping(true);
    try {
      const res = await workspaceFetch("/api/billing/trial", { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error((data as { error?: string }).error ?? "Failed to start trial.");
        return;
      }
      router.push("/dashboard");
    } catch {
      toast.error("Failed to start trial.");
    } finally {
      setSkipping(false);
    }
  }

  return (
    <div className="bg-background flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="mb-10 text-center">
        <div className="mb-4 flex items-center justify-center gap-2">
          <div className="bg-primary flex h-9 w-9 items-center justify-center rounded-lg">
            <span className="font-display text-primary-foreground text-sm font-bold">CF</span>
          </div>
          <span className="font-display text-foreground text-xl font-semibold">ClientFlow</span>
        </div>

        {isExpired ? (
          <>
            <h1 className="font-display text-foreground text-3xl font-bold">
              Your free trial has ended
            </h1>
            <p className="text-muted-foreground mt-2">
              Choose a plan to continue using ClientFlow.
            </p>
          </>
        ) : (
          <>
            <h1 className="font-display text-foreground text-3xl font-bold">Choose your plan</h1>
            <p className="text-muted-foreground mt-2">
              Start with a 14-day free trial. No credit card required.
            </p>
          </>
        )}
      </div>

      {plans.length === 0 ? (
        <div className="border-border bg-card text-muted-foreground w-full max-w-2xl rounded-xl border p-8 text-center text-sm">
          No plans are currently available.
        </div>
      ) : (
        <div className="grid w-full max-w-4xl grid-cols-1 gap-4 sm:grid-cols-3">
          {plans.map((plan) => {
            const isLoading = loadingPlan === plan.code;
            const featured = plan.recommendedBadge === "popular";
            const { label, period } = formatPrice(plan);

            return (
              <div
                key={plan.code}
                className={`flex flex-col rounded-xl border p-6 transition-shadow ${
                  featured
                    ? "border-primary from-brand-100/30 to-brand-100/10 ring-primary/20 bg-linear-to-b shadow-md ring-1"
                    : "border-border bg-card hover:shadow-sm"
                }`}
              >
                <div className="mb-4">
                  {featured ? (
                    <span className="bg-primary text-primary-foreground mb-2 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold tracking-widest uppercase">
                      <Sparkles size={9} /> Most Popular
                    </span>
                  ) : (
                    <span className="mb-2 inline-block h-5" />
                  )}
                  <h3 className="font-display text-foreground text-xl font-bold">{plan.name}</h3>
                  {plan.description && (
                    <p className="text-muted-foreground text-xs">{plan.description}</p>
                  )}
                </div>

                <div className="mb-5 flex items-end gap-1">
                  <span className="font-display text-foreground text-3xl font-extrabold tracking-tight">
                    {label}
                  </span>
                  {period && <span className="text-muted-foreground mb-1 text-sm">{period}</span>}
                </div>

                <div className="bg-border mb-4 h-px" />

                <ul className="mb-6 flex-1 space-y-2.5">
                  {plan.features.map((f) => (
                    <li key={f} className="text-foreground/80 flex items-start gap-2.5 text-sm">
                      <span className="bg-success/15 mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full">
                        <Check size={10} className="text-success" strokeWidth={3} />
                      </span>
                      {f}
                    </li>
                  ))}
                </ul>

                <Button
                  variant={featured ? "default" : "outline"}
                  className="w-full cursor-pointer"
                  disabled={isLoading || loadingPlan !== null || skipping}
                  onClick={() => handleSelectPlan(plan.code)}
                >
                  {isLoading ? (
                    <>
                      <Loader2 size={14} className="mr-1.5 animate-spin" />
                      Redirecting…
                    </>
                  ) : (
                    planCta(plan)
                  )}
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {!isExpired && (
        <div className="mt-8 text-center">
          <button
            onClick={handleSkip}
            disabled={skipping || loadingPlan !== null}
            className="text-muted-foreground hover:text-foreground cursor-pointer text-sm underline-offset-4 hover:underline disabled:opacity-50"
          >
            {skipping ? (
              <span className="flex items-center gap-1.5">
                <Loader2 size={13} className="animate-spin" /> Starting trial…
              </span>
            ) : (
              "Skip for now - start my 14-day free trial"
            )}
          </button>
        </div>
      )}
    </div>
  );
}
