import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { paginationForPage } from "@/schemas/pagination";
import { adminOrgsSearchParamsCache } from "@/schemas/admin/organizations";
import { listAdminOrganizations } from "@/server/admin/organizations";
import AdminOrganizationsPage from "./index";
import { getAdminPlanChoices } from "@/server/admin/plan-choices";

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
    status,
    plan,
  } = adminOrgsSearchParamsCache.parse(await searchParams);
  const { page, pageSize } = paginationForPage(requestedPage, requestedPageSize);

  const [result, choices] = await Promise.all([
    listAdminOrganizations({
      query: q || undefined,
      page,
      pageSize,
      sort: sort || undefined,
      order: order === "asc" ? "asc" : "desc",
      status: status || undefined,
      plan: plan || undefined,
    }),
    getAdminPlanChoices(),
  ]);

  return (
    <AdminOrganizationsPage
      data={result.data}
      pagination={result.pagination}
      planFilterOptions={choices.filters}
    />
  );
}
