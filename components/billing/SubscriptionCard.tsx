"use client";

import { useEffect, useState } from "react";
import { CreditCard, Sparkles, Loader2, CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BillingContext } from "@/core/billing/entity";
import { formatPrice, formatDate, getStatusStyle } from "@/core/billing/entity";

export function SubscriptionCard({
  subscription,
  onViewPlans,
  onManageBilling,
  portalLoading,
}: {
  subscription: BillingContext["subscription"];
  onViewPlans: () => void;
  onManageBilling?: () => void;
  portalLoading?: boolean;
}) {
  const [observedAt, setObservedAt] = useState(() => Date.now());
  useEffect(() => {
    if (!subscription?.currentPeriodEnd) return;
    const timer = setInterval(() => setObservedAt(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [subscription?.currentPeriodEnd]);
  if (!subscription) {
    return (
      <div className="rounded-card border-border bg-card shadow-cf-1 mb-8 border p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <CreditCard size={20} className="text-muted-foreground" />
              <h2 className="font-display text-foreground text-lg font-semibold">No Active Plan</h2>
            </div>
            <p className="text-muted-foreground mt-1 text-sm">
              You&apos;re not subscribed to any plan. Upgrade to unlock higher limits and premium
              features.
            </p>
          </div>
          <Button size="sm" className="shrink-0 cursor-pointer" onClick={onViewPlans}>
            <Sparkles size={14} className="mr-1.5" />
            View Plans
          </Button>
        </div>
      </div>
    );
  }

  const price =
    subscription.billingCycle === "yearly"
      ? formatPrice(subscription.yearlyPriceCents)
      : formatPrice(subscription.monthlyPriceCents);

  const cycle = subscription.billingCycle === "yearly" ? "year" : "month";

  const daysUntilRenewal = subscription.currentPeriodEnd
    ? Math.ceil(
        (new Date(subscription.currentPeriodEnd).getTime() - observedAt) / (1000 * 60 * 60 * 24),
      )
    : null;

  return (
    <div className="rounded-card border-primary/30 bg-brand-100/20 shadow-cf-1 mb-8 border p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <CreditCard size={20} className="text-primary" />
            <h2 className="font-display text-foreground text-lg font-semibold">
              {subscription.planName}
            </h2>
            <span
              className={`rounded-pill px-2 py-0.5 text-xs font-medium ${getStatusStyle(subscription.status)}`}
            >
              {subscription.status === "trialing"
                ? "Trial"
                : subscription.status === "active"
                  ? "Active"
                  : subscription.status}
            </span>
            {subscription.cancelAtPeriodEnd && (
              <span className="rounded-pill bg-warning/10 text-warning px-2 py-0.5 text-xs font-medium">
                Cancels at period end
              </span>
            )}
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            {price}/{cycle}
            {subscription.currentPeriodEnd && (
              <>
                {" "}
                · {subscription.status === "trialing" ? "Trial ends" : "Renews"}{" "}
                {formatDate(subscription.currentPeriodEnd)}
              </>
            )}
          </p>
          {daysUntilRenewal !== null && !subscription.cancelAtPeriodEnd && (
            <div className="rounded-pill bg-secondary text-muted-foreground mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 text-xs">
              <CalendarClock size={12} />
              {daysUntilRenewal <= 0
                ? subscription.status === "trialing"
                  ? "Trial ending today"
                  : "Renewing today"
                : daysUntilRenewal === 1
                  ? subscription.status === "trialing"
                    ? "Trial ends tomorrow"
                    : "Renews tomorrow"
                  : `${subscription.status === "trialing" ? "Trial ends" : "Renews"} in ${daysUntilRenewal} days`}
            </div>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" className="cursor-pointer" onClick={onViewPlans}>
            Change Plan
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="cursor-pointer"
            onClick={onManageBilling}
            disabled={portalLoading}
          >
            {portalLoading ? (
              <>
                <Loader2 size={14} className="mr-1.5 animate-spin" />
                Opening…
              </>
            ) : (
              "Manage Billing"
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
