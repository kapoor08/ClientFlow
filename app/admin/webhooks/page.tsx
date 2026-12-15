import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { paginationForPage } from "@/schemas/pagination";
import { adminWebhooksSearchParamsCache } from "@/schemas/admin/webhooks";
import { listAdminWebhooks } from "@/server/admin/webhooks";
import AdminWebhooksPage from "./index";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  await requirePlatformAdminPage();
  const {
    q,
    page: requestedPage,
    pageSize: requestedPageSize,
    status,
  } = adminWebhooksSearchParamsCache.parse(await searchParams);
  const { page, pageSize } = paginationForPage(requestedPage, requestedPageSize);

  const result = await listAdminWebhooks({
    query: q || undefined,
    page,
    pageSize,
    status: status || undefined,
  });

  return <AdminWebhooksPage data={result.data} pagination={result.pagination} />;
}
