import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { paginationForPage } from "@/schemas/pagination";
import { adminContactSearchParamsCache } from "@/schemas/admin/support";
import { listAdminContactSubmissions } from "@/server/admin/support";
import AdminContactSubmissionsPage from "./index";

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
  } = adminContactSearchParamsCache.parse(await searchParams);
  const { page, pageSize } = paginationForPage(requestedPage, requestedPageSize);

  const result = await listAdminContactSubmissions({
    query: q || undefined,
    page,
    pageSize,
    status: status || undefined,
  });

  return <AdminContactSubmissionsPage data={result.data} pagination={result.pagination} />;
}
