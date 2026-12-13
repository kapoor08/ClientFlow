import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { InvoiceListItem } from "@/core/invoices/entity";
import type { ColumnDef } from "@/components/data-table/types";
const mocks = vi.hoisted(() => ({ refresh: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("nuqs", () => ({
  parseAsString: { withDefault: () => ({ withOptions: () => ({}) }) },
  useQueryState: () => ["", vi.fn()],
}));
vi.mock("@/components/data-table", () => ({
  DataTable: ({
    data,
    columns,
  }: {
    data: InvoiceListItem[];
    columns: ColumnDef<InvoiceListItem>[];
  }) => (
    <>
      {data.map((row) => (
        <div key={row.id}>
          {columns.map((column) => (
            <div key={column.key}>{column.cell(row)}</div>
          ))}
        </div>
      ))}
    </>
  ),
  DateRangeFilter: () => null,
  FiltersPopover: () => null,
}));
vi.mock("@/components/data-table/RowActions", () => ({
  TipButton: ({
    label,
    onClick,
    disabled,
  }: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
  }) => (
    <button aria-label={label} onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
  TipLink: ({ label, href }: { label: string; href: string }) => <a href={href}>{label}</a>,
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/ui/dialog", () => {
  const Group = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: ({ children, open }: { children: ReactNode; open: boolean }) =>
      open ? <>{children}</> : null,
    DialogContent: Group,
    DialogFooter: Group,
    DialogHeader: Group,
    DialogTitle: Group,
  };
});
import { InvoicesTable } from "@/components/tables/InvoicesTable";
import { InvoiceDetailModal } from "@/components/tables/InvoiceDetailModal";
import { buildPaginationMeta } from "@/utils/pagination";
const invoice: InvoiceListItem = {
  id: "invoice",
  number: "INV-0001",
  title: "Work",
  status: "sent",
  isManual: true,
  clientId: null,
  clientName: null,
  amountDueCents: 2,
  amountPaidCents: 0,
  currencyCode: "USD",
  invoiceUrl: null,
  dueAt: "2026-11-26T00:00:00Z",
  paidAt: null,
  sentAt: null,
  createdAt: "2026-11-26",
};
beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
describe("active invoice table and detail modal", () => {
  it("confirms received full payment before locking the invoice", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"ok":true}'));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(
      <InvoicesTable initialInvoices={[invoice]} pagination={buildPaginationMeta(1, 1, 10)} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Mark as Paid" }));
    expect(fetch).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Mark as Paid" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(fetch).toHaveBeenCalledWith(
      "/api/invoices/invoice",
      expect.objectContaining({ body: '{"action":"mark_paid"}' }),
    );
  });
  it("cannot replace a newly opened invoice with an older response", async () => {
    let resolveOld: (response: Response) => void = () => {};
    vi.spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...invoice,
            id: "new",
            number: "INV-0002",
            title: "New",
            lineItems: [],
            notes: null,
          }),
        ),
      );
    const view = render(<InvoiceDetailModal invoiceId="old" onClose={() => {}} />);
    view.rerender(<InvoiceDetailModal invoiceId="new" onClose={() => {}} />);
    expect(await screen.findByText("INV-0002 - New")).toBeTruthy();
    await act(async () =>
      resolveOld(
        new Response(JSON.stringify({ ...invoice, title: "Old", lineItems: [], notes: null })),
      ),
    );
    expect(screen.queryByText("INV-0001 - Old")).toBeNull();
    expect(screen.getByText("INV-0002 - New")).toBeTruthy();
  });
  it("offers void instead of issued deletion and sends the correct action", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"ok":true}'));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <InvoicesTable initialInvoices={[invoice]} pagination={buildPaginationMeta(1, 1, 10)} />,
    );
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Void invoice" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    expect(fetch).toHaveBeenCalledWith(
      "/api/invoices/invoice",
      expect.objectContaining({ method: "PATCH", body: '{"action":"void"}' }),
    );
  });
  it.each(["paid", "void"])("does not offer invalid actions for %s", (status) => {
    render(
      <InvoicesTable
        initialInvoices={[{ ...invoice, status }]}
        pagination={buildPaginationMeta(1, 1, 10)}
      />,
    );
    for (const name of ["Delete", "Void invoice", "Mark as Paid", "Mark as Sent"])
      expect(screen.queryByRole("button", { name })).toBeNull();
  });
  it("keeps draft deletion available", () => {
    render(
      <InvoicesTable
        initialInvoices={[{ ...invoice, status: "draft" }]}
        pagination={buildPaginationMeta(1, 1, 10)}
      />,
    );
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });
  it("shows per-line rounded amounts and the stored total in the real detail modal", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ...invoice,
          lineItems: [
            { description: "First", quantity: 0.005, unitPriceCents: 100 },
            { description: "Second", quantity: 0.005, unitPriceCents: 100 },
          ],
          notes: null,
        }),
      ),
    );
    render(<InvoiceDetailModal invoiceId="invoice" onClose={() => {}} />);
    expect(await screen.findAllByText("$0.01")).toHaveLength(2);
    expect(screen.getAllByText("$0.02")).toHaveLength(2);
    expect(screen.getByText("Due").parentElement?.textContent).toContain("Nov 26, 2026");
  });
});
