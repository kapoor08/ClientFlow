import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { paginationForPage } from "@/schemas/pagination";
import { adminInvitationsSearchParamsCache } from "@/schemas/admin/invitations";
import { listAdminInvitations } from "@/server/admin/invitations";
import AdminInvitationsPage from "./index";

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
  } = adminInvitationsSearchParamsCache.parse(await searchParams);
  const { page, pageSize } = paginationForPage(requestedPage, requestedPageSize);

  const result = await listAdminInvitations({
    query: q || undefined,
    page,
    pageSize,
    status: status || undefined,
  });

  return <AdminInvitationsPage data={result.data} pagination={result.pagination} />;
}
