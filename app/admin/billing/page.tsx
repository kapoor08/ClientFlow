import { requirePlatformAdminPage } from "@/server/auth/admin-page";
import { paginationForPage } from "@/schemas/pagination";
import { adminBillingSearchParamsCache } from "@/schemas/admin/billing";
import { getAdminBillingStats, listAdminSubscriptions } from "@/server/admin/billing";
import { getAdminPlanChoices } from "@/server/admin/plan-choices";
import AdminBillingPage from "./index";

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
    plan,
    cycle,
  } = adminBillingSearchParamsCache.parse(await searchParams);
  const { page, pageSize } = paginationForPage(requestedPage, requestedPageSize);

  const [stats, result, choices] = await Promise.all([
    getAdminBillingStats(),
    listAdminSubscriptions({
      query: q || undefined,
      page,
      pageSize,
      status: status || undefined,
      plan: plan || undefined,
      cycle: cycle || undefined,
    }),
    getAdminPlanChoices(),
  ]);

  return (
    <AdminBillingPage
      stats={stats}
      data={result.data}
      pagination={result.pagination}
      planOptions={choices.assignments}
      planFilterOptions={choices.filters}
    />
  );
}
