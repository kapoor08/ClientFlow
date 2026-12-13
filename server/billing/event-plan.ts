import type { BatchItem } from "drizzle-orm/batch";
import type {
  onPaymentFailed,
  onInvoiceAvailable,
  onSubscriptionChanged,
} from "@/server/email/triggers";
import type { captureServerEvent } from "@/lib/analytics/server";
import type { WebhookEvent } from "@/schemas/webhooks";

export type BillingEffect =
  | { kind: "payment_failed"; input: Parameters<typeof onPaymentFailed>[0] }
  | { kind: "invoice_available"; input: Parameters<typeof onInvoiceAvailable>[0] }
  | { kind: "subscription_changed"; input: Parameters<typeof onSubscriptionChanged>[0] }
  | { kind: "analytics"; input: Parameters<typeof captureServerEvent>[0] }
  | {
      kind: "webhook";
      organizationId: string;
      event: WebhookEvent;
      payload: Record<string, unknown>;
    };
export type BillingEventPlan = { queries: BatchItem<"pg">[]; effects: BillingEffect[] };
