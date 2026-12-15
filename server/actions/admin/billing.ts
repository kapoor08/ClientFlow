"use server";

import { revalidatePath } from "next/cache";
import { getServerSession } from "@/server/auth/session";
import {
  extendTrial,
  changeSubscriptionPlan,
  setCancelAtPeriodEnd,
  refundStripeInvoice,
  type RefundResult,
} from "@/server/admin/billing";
import { extendTrialSchema, changePlanSchema, refundInvoiceSchema } from "@/schemas/admin/billing";
import { DomainError } from "@/server/domain-errors";
import { reportDiagnostic } from "@/server/observability/diagnostics";

function unauthorized() {
  return { error: "Unauthorized." };
}

async function requirePlatformAdmin() {
  const session = await getServerSession({ action: "platform-admin" });
  if (!session?.user?.isPlatformAdmin) return null;
  return session;
}

export async function extendTrialAction(values: unknown): Promise<{ error?: string }> {
  const session = await requirePlatformAdmin();
  if (!session) return unauthorized();

  const parsed = extendTrialSchema.safeParse(values);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };

  try {
    await extendTrial(
      parsed.data.subscriptionId,
      parsed.data.days,
      session.user.id,
      parsed.data.reason,
    );
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    reportDiagnostic(
      "error",
      "application.server.actions.admin.billing",
      "trial_extension_failed",
      error,
    );
    return { error: "Unable to extend the trial. Please try again." };
  }
  revalidatePath("/admin/billing");
  return {};
}

export async function changePlanAction(values: unknown): Promise<{ error?: string }> {
  const session = await requirePlatformAdmin();
  if (!session) return unauthorized();

  const parsed = changePlanSchema.safeParse(values);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };

  try {
    await changeSubscriptionPlan(
      parsed.data.subscriptionId,
      parsed.data.newPlanId,
      session.user.id,
      parsed.data.reason,
    );
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    reportDiagnostic(
      "error",
      "application.server.actions.admin.billing",
      "plan_change_failed",
      error,
    );
    return { error: "Unable to change the plan. Please try again." };
  }
  revalidatePath("/admin/billing");
  return {};
}

export async function cancelAtPeriodEndAction(
  subscriptionId: string,
  value: boolean,
): Promise<{ error?: string }> {
  const session = await requirePlatformAdmin();
  if (!session) return unauthorized();

  if (typeof subscriptionId !== "string" || !subscriptionId.trim() || typeof value !== "boolean")
    return { error: "A subscription and cancellation state are required." };
  try {
    await setCancelAtPeriodEnd(subscriptionId, value, session.user.id);
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message };
    reportDiagnostic(
      "error",
      "application.server.actions.admin.billing",
      "cancellation_change_failed",
      error,
    );
    return {
      error: "Unable to confirm the change. Refresh billing and check Stripe before retrying.",
    };
  }
  revalidatePath("/admin/billing");
  return {};
}

export async function refundInvoiceAction(
  values: unknown,
): Promise<{ error?: string; refund?: RefundResult }> {
  const session = await requirePlatformAdmin();
  if (!session) return unauthorized();

  const parsed = refundInvoiceSchema.safeParse(values);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };

  try {
    const refund = await refundStripeInvoice(parsed.data.invoiceId, session.user.id, {
      amountCents: parsed.data.amountCents,
      reason: parsed.data.reason,
    });
    revalidatePath("/admin/billing");
    return { refund };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Refund failed.";
    return { error: message };
  }
}
