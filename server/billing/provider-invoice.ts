import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { invoices } from "@/db/schema";
import { db } from "@/server/db/client";
import type { BillingEventPlan } from "./event-plan";

type ProviderInvoice = typeof invoices.$inferInsert & {
  externalInvoiceId: string;
  subscriptionId: string;
  status: "paid" | "payment_failed";
};

/** Stage an atomic identity upsert, followed by an ownership assertion in the
 * same billing batch. A collision must never reassign another tenant's invoice
 * or silently complete the event without an applicable invoice.
 */
export function stageProviderInvoice(work: BillingEventPlan, input: ProviderInvoice) {
  if (!input.externalInvoiceId.trim()) throw new Error("Missing provider invoice identity.");
  const owned = and(
    eq(invoices.externalInvoiceId, input.externalInvoiceId),
    eq(invoices.organizationId, input.organizationId),
    eq(invoices.subscriptionId, input.subscriptionId),
    eq(invoices.isManual, false),
  );
  // Identity and creation time never change on conflict. Failure updates only
  // unpaid rows; successful payment preserves any already-recorded refund.
  work.queries.push(
    db
      .insert(invoices)
      .values(input)
      .onConflictDoUpdate({
        target: invoices.externalInvoiceId,
        set: {
          number: input.number,
          status: input.status,
          amountDueCents: input.amountDueCents,
          amountPaidCents: input.amountPaidCents,
          currencyCode: input.currencyCode,
          invoiceUrl: input.invoiceUrl,
          dueAt: input.dueAt,
          subtotalCents: input.subtotalCents,
          taxBreakdown: input.taxBreakdown,
          gstinAtInvoice: input.gstinAtInvoice,
          hsnSacCode: input.hsnSacCode,
          ...(input.status === "paid"
            ? {
                status: sql`case when ${invoices.status} in ('refunded','partially_refunded') then ${invoices.status} else 'paid' end`,
                paidAt: sql`coalesce(${invoices.paidAt}, ${input.paidAt ?? null})`,
                dunningStage: 0,
                lastDunningAt: null,
              }
            : {}),
          updatedAt: new Date(),
        },
        setWhere: and(
          owned,
          input.status === "payment_failed"
            ? sql`${invoices.status} not in ('paid','refunded','partially_refunded')`
            : undefined,
        ),
      }),
    db.execute(sql`select 1 / count(*)::integer as ownership from ${invoices} where ${owned}`),
  );
}
