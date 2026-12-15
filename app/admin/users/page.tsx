import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { paginationForPage } from "@/schemas/pagination";
import { adminUsersSearchParamsCache } from "@/schemas/admin/users";
import { listAdminUsers } from "@/server/admin/users";
import AdminUsersPage from "./index";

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
    sort,
    order,
    verified,
    platformAdmin,
  } = adminUsersSearchParamsCache.parse(await searchParams);
  const { page, pageSize } = paginationForPage(requestedPage, requestedPageSize);

  const result = await listAdminUsers({
    query: q || undefined,
    page,
    pageSize,
    sort: sort || undefined,
    order: order === "asc" ? "asc" : "desc",
    verified: verified || undefined,
    platformAdmin: platformAdmin || undefined,
  });

  return <AdminUsersPage data={result.data} pagination={result.pagination} />;
}
