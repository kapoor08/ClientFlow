import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { InvoicesList } from "@/components/billing/InvoicesList";
import { buildPaginationMeta } from "@/utils/pagination";
import type { BillingInvoiceHistory } from "@/shared/contracts/billing-history";
vi.mock("@/components/data-table", () => ({
  DateRangeFilter: () => null,
  RowActions: () => null,
  FiltersPopover: ({ filters }: { filters: { onChange: (v: string) => void }[] }) => (
    <button onClick={() => filters[0].onChange("paid")}>Filter paid</button>
  ),
}));
afterEach(cleanup);
const history = (change: Partial<BillingInvoiceHistory> = {}): BillingInvoiceHistory => ({
  source: "stripe",
  coverage: "partial",
  totalIsExact: false,
  limitations: ["scan_limit"],
  requests: 5,
  scanned: 500,
  asOf: "2026-12-09T00:00:00Z",
  ...change,
});
function view(value: BillingInvoiceHistory, total = 25, page = 2) {
  return render(
    <NuqsTestingAdapter searchParams={`?page=${page}`}>
      <InvoicesList
        invoices={[]}
        pagination={buildPaginationMeta(total, page, 10)}
        history={value}
      />
    </NuqsTestingAdapter>,
  );
}
describe("CF-105 honest billing history controls", () => {
  it("labels bounded counts as available matches and explains missing history", () => {
    view(history());
    expect(screen.getByRole("status")).toHaveTextContent(
      "Some billing history could not be loaded",
    );
    expect(screen.getByText("Showing 11-20 of 25 available matches")).toBeInTheDocument();
    expect(
      screen.getByText("No matching invoices were found in the available billing history."),
    ).toBeInTheDocument();
  });
  it("does not call an incomplete empty history an exhaustive absence", () => {
    view(history(), 0, 1);
    expect(screen.getByText("No matches in available history")).toBeInTheDocument();
    expect(screen.queryByText("No invoices")).not.toBeInTheDocument();
  });
  it("identifies local fallback when the provider is unavailable", () => {
    view(history({ source: "database", limitations: ["provider_unavailable"] }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing stored billing records, which may be incomplete",
    );
  });
  it("allows exact totals when the selected provider history was completely scanned", () => {
    view(history({ coverage: "complete", totalIsExact: true, limitations: [] }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByText("Showing 11-20 of 25 invoices")).toBeInTheDocument();
  });
  it("handles valid page numbers beyond the available window without negative ranges", () => {
    view(history(), 25, 100);
    expect(screen.getByText("No invoices on this page (25 available matches)")).toBeInTheDocument();
  });
  it("resets pagination when the status filter changes", async () => {
    const update = vi.fn();
    render(
      <NuqsTestingAdapter searchParams="?page=5" onUrlUpdate={update}>
        <InvoicesList
          invoices={[]}
          pagination={buildPaginationMeta(50, 5, 10)}
          history={history()}
        />
      </NuqsTestingAdapter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Filter paid" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const params = update.mock.calls.at(-1)![0].searchParams as URLSearchParams;
    expect(params.get("status")).toBe("paid");
    expect(params.has("page")).toBe(false);
  });
});
