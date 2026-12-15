"use client";

import { useState } from "react";
import { CalendarPlus, ArrowLeftRight, Ban, RefreshCcw } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { cancelAtPeriodEndAction } from "@/server/actions/admin/billing";
import { ExtendTrialDialog } from "./ExtendTrialDialog";
import { ChangePlanDialog } from "./ChangePlanDialog";
import { RefundInvoiceDialog } from "./RefundInvoiceDialog";
import type { AdminSubscriptionRow } from "@/server/admin/billing";
import { TipButton, TooltipProvider } from "@/components/data-table/RowActions";
import { AdminActionConfirmation } from "@/components/admin/shared/AdminActionConfirmation";

type PlanOption = { value: string; label: string };

type Props = {
  subscription: AdminSubscriptionRow;
  planOptions: PlanOption[];
};

export function BillingRowActions({ subscription, planOptions }: Props) {
  const router = useRouter();
  const [extendOpen, setExtendOpen] = useState(false);
  const [changePlanOpen, setChangePlanOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);

  const isTrialing = subscription.status === "trialing";
  const canManageRenewal =
    !!subscription.stripeSubscriptionId &&
    ["active", "trialing", "past_due", "unpaid"].includes(subscription.status);

  return (
    <>
      <TooltipProvider>
        <div className="flex items-center gap-0.5">
          {isTrialing && (
            <TipButton label="Extend trial" onClick={() => setExtendOpen(true)}>
              <CalendarPlus size={14} />
            </TipButton>
          )}
          <TipButton label="Change plan" onClick={() => setChangePlanOpen(true)}>
            <ArrowLeftRight size={14} />
          </TipButton>
          <TipButton label="Refund invoice" onClick={() => setRefundOpen(true)} variant="warning">
            <RefreshCcw size={14} />
          </TipButton>
          {canManageRenewal && (
            <AdminActionConfirmation
              key={subscription.cancelAtPeriodEnd ? "resume" : "cancel"}
              triggerLabel={
                subscription.cancelAtPeriodEnd ? "Resume renewal" : "Cancel at period end"
              }
              title={
                subscription.cancelAtPeriodEnd
                  ? `Resume renewal for ${subscription.orgName}?`
                  : `Schedule cancellation for ${subscription.orgName}?`
              }
              description={
                subscription.cancelAtPeriodEnd
                  ? `Remove the scheduled cancellation for ${subscription.orgName} in Stripe. The subscription will renew and may be charged at the next billing period.`
                  : `Schedule cancellation for ${subscription.orgName} in Stripe at the end of the billing period. Access continues until the period ends; renewal will stop.`
              }
              confirmLabel={
                subscription.cancelAtPeriodEnd ? "Resume renewal" : "Schedule cancellation"
              }
              pendingLabel="Updating billing…"
              icon={
                subscription.cancelAtPeriodEnd ? (
                  <RefreshCcw size={14} aria-hidden="true" />
                ) : (
                  <Ban size={14} aria-hidden="true" />
                )
              }
              destructive={!subscription.cancelAtPeriodEnd}
              failureMessage="Unable to confirm the billing change. Refresh billing and check Stripe before retrying."
              onConfirm={() =>
                cancelAtPeriodEndAction(subscription.id, !subscription.cancelAtPeriodEnd)
              }
              onSuccess={() => {
                toast.success(
                  subscription.cancelAtPeriodEnd
                    ? "Scheduled cancellation removed in Stripe. Renewal resumed."
                    : "Cancellation scheduled in Stripe for the end of the billing period.",
                );
                router.refresh();
              }}
            />
          )}
        </div>
      </TooltipProvider>

      <ExtendTrialDialog
        subscriptionId={subscription.id}
        orgName={subscription.orgName}
        open={extendOpen}
        onOpenChange={setExtendOpen}
      />
      <ChangePlanDialog
        subscriptionId={subscription.id}
        orgName={subscription.orgName}
        currentPlanId={subscription.planId}
        currentPlanName={subscription.planName}
        planOptions={planOptions}
        open={changePlanOpen}
        onOpenChange={setChangePlanOpen}
      />
      <RefundInvoiceDialog
        subscriptionId={subscription.id}
        orgName={subscription.orgName}
        open={refundOpen}
        onOpenChange={setRefundOpen}
      />
    </>
  );
}
