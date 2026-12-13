import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { InvoiceListItem } from "@/core/invoices/entity";
vi.mock("@/components/ui/dropdown-menu", () => {
  const Group = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    DropdownMenu: Group,
    DropdownMenuContent: Group,
    DropdownMenuTrigger: Group,
    DropdownMenuSeparator: () => null,
    DropdownMenuItem: ({ children, onClick }: { children: ReactNode; onClick?: () => void }) => (
      <button onClick={onClick}>{children}</button>
    ),
  };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { InvoiceRow } from "@/components/invoices/InvoiceRow";
const invoice: InvoiceListItem = {
  id: "invoice",
  number: "INV-0001",
  title: "Work",
  status: "sent",
  isManual: true,
  clientId: null,
  clientName: null,
  amountDueCents: 100,
  amountPaidCents: 0,
  currencyCode: "USD",
  invoiceUrl: null,
  dueAt: null,
  paidAt: null,
  sentAt: null,
  createdAt: "2026-11-26",
};
const updated = vi.fn();
beforeEach(() => {
  vi.restoreAllMocks();
  updated.mockClear();
});
function show(status: string, isManual = true) {
  render(
    <table>
      <tbody>
        <InvoiceRow invoice={{ ...invoice, status, isManual }} onUpdated={updated} />
      </tbody>
    </table>,
  );
}
describe("invoice retention controls", () => {
  it("offers deletion only for a draft and voiding for an issued unpaid invoice", () => {
    show("sent");
    expect(screen.queryByText("Delete")).toBeNull();
    expect(screen.getByText("Void Invoice")).toBeTruthy();
  });
  it("offers deletion for a draft", () => {
    show("draft");
    expect(screen.getByText("Delete")).toBeTruthy();
  });
  it.each(["paid", "void"])("hides mutation actions for %s", (status) => {
    show(status);
    expect(screen.queryByText("Delete")).toBeNull();
    expect(screen.queryByText("Void Invoice")).toBeNull();
    expect(screen.queryByText("Mark as Paid")).toBeNull();
    expect(screen.queryByText("Mark as Sent")).toBeNull();
  });
  it("does not offer manual mutation actions for provider invoices", () => {
    show("draft", false);
    expect(screen.queryByText("Delete")).toBeNull();
    expect(screen.queryByText("Void Invoice")).toBeNull();
  });
  it("requires confirmation then calls the void endpoint and refreshes", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"ok":true}'));
    show("sent");
    fireEvent.click(screen.getByText("Void Invoice"));
    await waitFor(() => expect(updated).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/invoices/invoice",
      expect.objectContaining({ method: "PATCH", body: '{"action":"void"}' }),
    );
  });
});
