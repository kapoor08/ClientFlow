import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { paginationForPage } from "@/schemas/pagination";
import { adminAuditLogsSearchParamsCache } from "@/schemas/admin/audit-logs";
import { listAdminAuditLogs } from "@/server/admin/audit-logs";
import AdminAuditLogsPage from "./index";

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
    entityType,
    source,
    actor,
    dateFrom,
    dateTo,
  } = adminAuditLogsSearchParamsCache.parse(await searchParams);
  const { page, pageSize } = paginationForPage(requestedPage, requestedPageSize);

  const result = await listAdminAuditLogs({
    query: q || undefined,
    page,
    pageSize,
    entityType: entityType || undefined,
    source: source || undefined,
    actor: actor || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  });

  return <AdminAuditLogsPage data={result.data} pagination={result.pagination} />;
}
