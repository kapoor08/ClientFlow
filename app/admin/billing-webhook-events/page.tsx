import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { paginationForPage } from "@/schemas/pagination";
import { PageHeader } from "@/components/ui/page-header";
import { BillingWebhookEventsTable } from "@/components/admin/billing-webhook-events/BillingWebhookEventsTable";
import { listBillingWebhookEvents } from "@/server/admin/billing-webhook-events";
import { adminBillingWebhookEventsSearchParamsCache } from "@/schemas/admin/billing-webhook-events";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  await requirePlatformAdminPage();
  const {
    page: requestedPage,
    pageSize: requestedPageSize,
    status,
  } = adminBillingWebhookEventsSearchParamsCache.parse(await searchParams);
  const { page, pageSize } = paginationForPage(requestedPage, requestedPageSize);

  const result = await listBillingWebhookEvents({
    page,
    pageSize,
    status: (status || "failed") as "failed" | "processed" | "all",
  });

  return (
    <div>
      <PageHeader
        title="Stripe webhook events"
        description="Inbound Stripe events and notification work. Deferred events retry when prerequisites become available. Failed or interrupted events can be retried after their cause is fixed. Legacy events and uncertain notifications require reconciliation."
      />
      <BillingWebhookEventsTable data={result.data} pagination={result.pagination} />
    </div>
  );
}
