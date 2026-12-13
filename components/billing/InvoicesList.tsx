"use client";

import { useTransition } from "react";
import { parseAsInteger, parseAsString, useQueryStates } from "nuqs";
import { DateRangeFilter, FiltersPopover, RowActions } from "@/components/data-table";
import type { BillingInvoiceItem } from "@/core/billing/entity";
import { formatDate, formatPrice, getStatusStyle } from "@/core/billing/entity";
import { BILLING_INVOICE_STATUS_OPTIONS as STATUS_OPTIONS } from "@/constants/billing";
import { Button } from "@/components/ui/button";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
} from "@/components/ui/pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { PaginationMeta } from "@/utils/pagination";
import {
  billingHistoryNotice,
  type BillingInvoiceHistory,
} from "@/shared/contracts/billing-history";

const PAGE_SIZE_OPTIONS = [10, 20, 30, 40, 50];

function buildPageNumbers(current: number, total: number): (number | "...")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | "...")[] = [1];
  if (current > 3) pages.push("...");
  for (let i = Math.max(2, current - 1); i <= Math.min(total - 1, current + 1); i++) {
    pages.push(i);
  }
  if (current < total - 2) pages.push("...");
  pages.push(total);
  return pages;
}

function BillingInvoicesPagination({
  pagination,
  partial,
}: {
  pagination: PaginationMeta;
  partial: boolean;
}) {
  const [, startTransition] = useTransition();
  const [, setParams] = useQueryStates(
    {
      page: parseAsInteger.withDefault(1),
      pageSize: parseAsInteger.withDefault(10),
    },
    { shallow: false, startTransition, clearOnDefault: true },
  );

  const pages = buildPageNumbers(pagination.page, pagination.pageCount);
  const rangeStart = (pagination.page - 1) * pagination.pageSize + 1;
  const rangeEnd = Math.min(pagination.page * pagination.pageSize, pagination.total);

  function goToPage(page: number) {
    setParams({ page: page <= 1 ? null : page });
  }

  const pageSizeSelect = (
    <Select
      value={String(pagination.pageSize)}
      onValueChange={(value) =>
        setParams({
          pageSize: Number(value) === 10 ? null : Number(value),
          page: null,
        })
      }
    >
      <SelectTrigger size="sm" className="h-7 cursor-pointer bg-white text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" side="top" className="w-fit!">
        {PAGE_SIZE_OPTIONS.map((size) => (
          <SelectItem key={size} value={String(size)} className="cursor-pointer text-xs">
            {size} / page
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-muted-foreground text-xs">
        {pagination.total === 0
          ? partial
            ? "No matches in available history"
            : "No invoices"
          : rangeStart > pagination.total
            ? `No invoices on this page (${pagination.total} ${partial ? "available matches" : "invoices"})`
            : pagination.pageCount <= 1
              ? `${pagination.total} ${partial ? "available matches" : pagination.total === 1 ? "invoice" : "invoices"}`
              : `Showing ${rangeStart}-${rangeEnd} of ${pagination.total} ${partial ? "available matches" : "invoices"}`}
      </p>

      {pagination.pageCount > 1 ? (
        <Pagination className="mx-0 w-fit">
          <PaginationContent>
            <PaginationItem>{pageSizeSelect}</PaginationItem>

            <PaginationItem>
              <Button
                variant="ghost"
                size="default"
                className="pl-1.5!"
                disabled={!pagination.hasPreviousPage}
                onClick={() => goToPage(pagination.page - 1)}
              >
                Previous
              </Button>
            </PaginationItem>

            {pages.map((page, index) =>
              page === "..." ? (
                <PaginationItem key={`ellipsis-${index}`}>
                  <PaginationEllipsis />
                </PaginationItem>
              ) : (
                <PaginationItem key={page}>
                  <Button
                    variant={page === pagination.page ? "outline" : "ghost"}
                    size="icon"
                    className="size-8"
                    onClick={() => goToPage(page as number)}
                  >
                    {page}
                  </Button>
                </PaginationItem>
              ),
            )}

            <PaginationItem>
              <Button
                variant="ghost"
                size="default"
                className="pr-1.5!"
                disabled={!pagination.hasNextPage}
                onClick={() => goToPage(pagination.page + 1)}
              >
                Next
              </Button>
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      ) : (
        <div className="w-28">{pageSizeSelect}</div>
      )}
    </div>
  );
}

function InvoiceRow({ invoice }: { invoice: BillingInvoiceItem }) {
  const amount =
    invoice.status === "paid"
      ? formatPrice(invoice.amountPaidCents, invoice.currencyCode ?? "USD")
      : formatPrice(invoice.amountDueCents, invoice.currencyCode ?? "USD");

  const reference =
    invoice.number ?? invoice.externalInvoiceId ?? invoice.id.slice(0, 8).toUpperCase();

  return (
    <tr className="border-border hover:bg-secondary/30 border-b transition-colors last:border-0">
      <td className="text-muted-foreground px-4 py-3 font-mono text-xs">{reference}</td>
      <td className="text-foreground px-4 py-3 font-medium">{amount}</td>
      <td className="px-4 py-3">
        <span
          className={`rounded-pill inline-flex px-2 py-0.5 text-xs font-medium capitalize ${getStatusStyle(invoice.status)}`}
        >
          {invoice.status}
        </span>
      </td>
      <td className="text-muted-foreground hidden px-4 py-3 text-xs md:table-cell">
        {formatDate(invoice.createdAt)}
      </td>
      <td className="px-4 py-3 text-right">
        <RowActions
          viewHref={invoice.invoiceUrl ?? undefined}
          downloadHref={invoice.invoicePdfUrl ?? undefined}
          downloadFileName={`${invoice.number ?? invoice.externalInvoiceId ?? invoice.id}.pdf`}
        />
      </td>
    </tr>
  );
}

export function InvoicesList({
  invoices,
  pagination,
  history,
}: {
  invoices: BillingInvoiceItem[];
  pagination: PaginationMeta;
  history?: BillingInvoiceHistory;
}) {
  const [, startTransition] = useTransition();
  const notice = billingHistoryNotice(history);
  const [{ status }, setFilters] = useQueryStates(
    { status: parseAsString.withDefault(""), page: parseAsInteger.withDefault(1) },
    { shallow: false, startTransition, clearOnDefault: true },
  );

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-display text-foreground text-lg font-semibold">
          Subscription Billing History
        </h2>
        <div className="flex items-center gap-2">
          <FiltersPopover
            filters={[
              {
                key: "status",
                label: "Status",
                options: STATUS_OPTIONS,
                value: status,
                onChange: (val) => setFilters({ status: val || null, page: null }),
              },
            ]}
          />
          <DateRangeFilter key={status} />
        </div>
      </div>

      {notice && (
        <p role="status" className="text-muted-foreground mb-4 text-sm">
          {notice}
        </p>
      )}

      <div className="rounded-card border-border bg-card shadow-cf-1 overflow-hidden border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-border bg-secondary/50 border-b">
              <th className="text-muted-foreground px-4 py-3 text-left text-xs font-semibold">
                Invoice
              </th>
              <th className="text-muted-foreground px-4 py-3 text-left text-xs font-semibold">
                Amount
              </th>
              <th className="text-muted-foreground px-4 py-3 text-left text-xs font-semibold">
                Status
              </th>
              <th className="text-muted-foreground hidden px-4 py-3 text-left text-xs font-semibold md:table-cell">
                Issued
              </th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {!invoices.length ? (
              <tr>
                <td colSpan={5} className="text-muted-foreground px-4 py-12 text-center text-sm">
                  {notice
                    ? "No matching invoices were found in the available billing history."
                    : "No subscription invoices found for the selected period."}
                </td>
              </tr>
            ) : (
              invoices.map((invoice) => <InvoiceRow key={invoice.id} invoice={invoice} />)
            )}
          </tbody>
        </table>
      </div>

      <BillingInvoicesPagination pagination={pagination} partial={!!notice} />
    </>
  );
}
