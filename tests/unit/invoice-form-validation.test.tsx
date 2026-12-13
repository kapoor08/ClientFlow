import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
const mocks = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast: mocks }));
vi.mock("@/components/ui/dialog", () => {
  const Group = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return { Dialog: Group, DialogContent: Group, DialogHeader: Group, DialogTitle: Group };
});
vi.mock("@/components/ui/select", () => ({
  Select: ({
    children,
    value,
    onValueChange,
  }: {
    children: ReactNode;
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <select value={value} onChange={(event) => onValueChange(event.target.value)}>
      <option value="">Choose</option>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <option value={value}>{children}</option>
  ),
}));
vi.mock("@/components/form", () => ({
  DatePicker: ({ onChange }: { onChange: (date: Date) => void }) => (
    <button type="button" onClick={() => onChange(new Date(2026, 10, 26))}>
      Select due date
    </button>
  ),
}));
import { CreateInvoiceDialog } from "@/components/invoices/CreateInvoiceDialog";
vi.mock("@/components/invoices/InvoiceClientPicker", () => ({
  InvoiceClientPicker: ({
    value,
    onChange,
  }: {
    value: { id: string; name: string } | null;
    onChange: (client: { id: string; name: string } | null) => void;
  }) => (
    <select
      aria-label="Client"
      value={value?.id ?? ""}
      onChange={(event) =>
        onChange({ id: event.target.value, name: event.target.selectedOptions[0].text })
      }
    >
      <option value="">Choose client</option>
      <option value="client">Client</option>
      <option value="other-client">Other client</option>
    </select>
  ),
}));
const callback = vi.fn();
beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
function show(
  currency = "EUR",
  taxSeller?: {
    name: string;
    gstin: string | null;
    gstStateCode: string | null;
    gstLegalName: string | null;
  },
) {
  render(
    <CreateInvoiceDialog
      open
      onClose={callback}
      onCreated={callback}
      defaultCurrencyCode={currency}
      taxSeller={taxSeller}
    />,
  );
  fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "client" } });
  fireEvent.change(screen.getByLabelText("Title *"), { target: { value: "Work" } });
  fireEvent.change(screen.getByPlaceholderText("Service description"), {
    target: { value: "Work" },
  });
}
describe("CF-033 invoice form money", () => {
  it("clears the previous client's tax identifiers when another client is selected", () => {
    show("INR", {
      name: "Seller",
      gstLegalName: null,
      gstin: "27AAACR5055K1Z5",
      gstStateCode: "27",
    });
    fireEvent.change(screen.getAllByRole("combobox")[2], { target: { value: "gst18" } });
    fireEvent.change(screen.getByLabelText("Supply state code"), { target: { value: "27" } });
    fireEvent.change(screen.getByLabelText("Buyer GSTIN (optional)"), {
      target: { value: "27AAACR5055K1Z5" },
    });
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "other-client" } });
    expect((screen.getByLabelText("Supply state code") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Buyer GSTIN (optional)") as HTMLInputElement).value).toBe("");
  });
  it("previews and submits the explicit service GST treatment", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"invoiceId":"invoice"}', { status: 201 }));
    show("INR", {
      name: "Seller",
      gstLegalName: null,
      gstin: "27AAACR5055K1Z5",
      gstStateCode: "27",
    });
    fireEvent.change(screen.getByLabelText("Unit price 1"), { target: { value: "100.00" } });
    fireEvent.change(screen.getAllByRole("combobox")[2], { target: { value: "gst18" } });
    fireEvent.change(screen.getByLabelText("Supply state code"), { target: { value: "27" } });
    expect(screen.getByText(/GST:.*18\.00/)).toBeTruthy();
    expect(screen.getByText(/Total:.*118\.00/)).toBeTruthy();
    fireEvent.submit(screen.getByRole("button", { name: "Create Invoice" }).closest("form")!);
    await waitFor(() => expect(callback).toHaveBeenCalled());
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toMatchObject({
      tax: { mode: "gst18", buyerStateCode: "27" },
      currencyCode: "INR",
    });
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).not.toHaveProperty("taxBreakdown");
  });
  it("previews and submits the same rounded amount in the selected currency", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"invoiceId":"invoice"}', { status: 201 }));
    show();
    fireEvent.click(screen.getByText("Select due date"));
    fireEvent.change(screen.getByLabelText("Quantity 1"), { target: { value: "0.005" } });
    fireEvent.change(screen.getByLabelText("Unit price 1"), { target: { value: "1.00" } });
    expect(screen.getByText("Total: €0.01")).toBeTruthy();
    fireEvent.submit(screen.getByRole("button", { name: "Create Invoice" }).closest("form")!);
    await waitFor(() => expect(callback).toHaveBeenCalled());
    const body = JSON.parse(fetch.mock.calls[0][1]?.body as string);
    expect(body).toMatchObject({
      currencyCode: "EUR",
      dueAt: "2026-11-26",
      lineItems: [{ quantity: 0.005, unitPriceCents: 100 }],
    });
    expect(body).not.toHaveProperty("amountDueCents");
  });
  it("rejects fractional cents instead of silently rounding the entered price", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    show();
    fireEvent.change(screen.getByLabelText("Unit price 1"), { target: { value: "1.005" } });
    fireEvent.submit(screen.getByRole("button", { name: "Create Invoice" }).closest("form")!);
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalled();
  });
  it("requires explicit currency selection for an unsupported organization default", () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    show("JPY");
    expect((screen.getAllByRole("combobox")[1] as HTMLSelectElement).value).toBe("");
    fireEvent.submit(screen.getByRole("button", { name: "Create Invoice" }).closest("form")!);
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalled();
  });
});
