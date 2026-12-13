import { paginationForPage } from "@/schemas/pagination";
import { ListPageLayout } from "@/components/layout/templates/ListPageLayout";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { listInvoicesForUser, getInvoiceTaxSellerForUser } from "@/server/invoices";
import { invoicesSearchParamsCache } from "@/core/invoices/searchParams";
import { InvoicesTable } from "@/components/tables/InvoicesTable";
import { CreateInvoiceButton } from "@/components/invoices";
import { toInvoiceListItem } from "@/server/invoices/transport";

type InvoicesPageProps = {
  searchParams: Promise<Record<string, string | string[]>>;
};

const InvoicesPage = async ({ searchParams }: InvoicesPageProps) => {
  const session = await getServerSession({ feature: "invoices" });
  const {
    q,
    status,
    sort,
    order,
    dateFrom,
    dateTo,
    page: requestedPage,
    pageSize: requestedPageSize,
  } = invoicesSearchParamsCache.parse(await searchParams);
  const { page, pageSize } = paginationForPage(requestedPage, requestedPageSize);

  const [result, ctx, taxSeller] = await Promise.all([
    listInvoicesForUser(session!.user.id, {
      query: q,
      status: status || undefined,
      sort: sort || undefined,
      order: (order as "asc" | "desc") || "desc",
      dateFrom: dateFrom ? new Date(dateFrom) : undefined,
      dateTo: dateTo ? new Date(dateTo) : undefined,
      page,
      pageSize,
    }),
    getOrganizationSettingsContextForUser(session!.user.id),
    getInvoiceTaxSellerForUser(session!.user.id),
  ]);

  if (!result) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-muted-foreground">No active organization found.</p>
      </div>
    );
  }

  const canManage = ctx?.canManageSettings ?? false;

  // Serialize Date objects to ISO strings for client components
  const invoices = result.invoices.map(toInvoiceListItem);

  return (
    <ListPageLayout
      title="Invoices"
      description="Manage and track client invoices"
      action={
        canManage ? (
          <CreateInvoiceButton
            currencyCode={ctx?.currencyCode ?? "USD"}
            taxSeller={taxSeller ?? undefined}
          />
        ) : undefined
      }
    >
      <InvoicesTable initialInvoices={invoices} pagination={result.pagination} />
    </ListPageLayout>
  );
};

export default InvoicesPage;
