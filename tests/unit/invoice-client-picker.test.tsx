import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import {
  InvoiceClientPicker,
  type InvoiceClientOption,
} from "@/components/invoices/InvoiceClientPicker";
import { CreateInvoiceDialog } from "@/components/invoices/CreateInvoiceDialog";
import { buildPaginationMeta } from "@/utils/pagination";
import { clientKeys } from "@/core/clients/useCase";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/ui/dialog", () => {
  const Group = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return { Dialog: Group, DialogContent: Group, DialogHeader: Group, DialogTitle: Group };
});
vi.mock("@/components/form", () => ({ DatePicker: () => null }));
vi.mock("@/components/ui/select", () => ({
  Select: ({
    children,
    value,
    onValueChange,
  }: {
    children: ReactNode;
    value: string;
    onValueChange(value: string): void;
  }) => (
    <select value={value} onChange={(event) => onValueChange(event.target.value)}>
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

const rows = Array.from({ length: 205 }, (_, index) => ({
  id: `client-${index}`,
  name: `Client ${String(index).padStart(3, "0")}`,
}));
const fetchMock = vi.fn();
let client: QueryClient;
function response(input: RequestInfo | URL) {
  const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
  const query = url.searchParams.get("q")?.toLowerCase() ?? "";
  const page = Number(url.searchParams.get("page") ?? 1);
  const size = Number(url.searchParams.get("pageSize"));
  const filtered = rows.filter((row) => row.name.toLowerCase().includes(query));
  return Response.json({
    clients: filtered.slice((page - 1) * size, page * size),
    pagination: buildPaginationMeta(filtered.length, page, size),
    access: { organizationId: "org", visible: true },
  });
}
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  fetchMock.mockReset().mockImplementation(async (input: RequestInfo | URL) => response(input));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});
function show(children: ReactNode) {
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}
function Picker({ enabled = true }: { enabled?: boolean }) {
  const [value, setValue] = useState<InvoiceClientOption | null>(null);
  return <InvoiceClientPicker value={value} onChange={setValue} enabled={enabled} />;
}

describe("CF-102 searchable invoice client picker", () => {
  it("retrieves a client beyond the first 200 and submits its actual ID through the invoice form", async () => {
    const created = vi.fn();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "POST"
        ? Response.json({ invoiceId: "invoice" }, { status: 201 })
        : response(input),
    );
    show(<CreateInvoiceDialog open onClose={vi.fn()} onCreated={created} />);
    // The full invoice form renders currency/tax controls as well as the
    // picker. Give its initial accessible-tree query a bounded cold-run window.
    await screen.findByRole("option", { name: "Client 000" }, { timeout: 5000 });
    for (let page = 2; page <= 11; page++) {
      fireEvent.click(screen.getByRole("button", { name: "Next clients" }));
      await waitFor(() =>
        expect(screen.getByRole("status").textContent).toContain(`Page ${page} of 11`),
      );
    }
    fireEvent.change(screen.getByLabelText("Client *"), { target: { value: "client-204" } });
    fireEvent.change(screen.getByLabelText("Search clients"), { target: { value: "Client 000" } });
    await screen.findByRole("option", { name: "Client 000" });
    expect((screen.getByLabelText("Client *") as HTMLSelectElement).value).toBe("client-204");
    expect(screen.getByText("Selected client: Client 204")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Title *"), { target: { value: "Work" } });
    fireEvent.change(screen.getByPlaceholderText("Service description"), {
      target: { value: "Work" },
    });
    fireEvent.change(screen.getByLabelText("Unit price 1"), { target: { value: "10.00" } });
    fireEvent.submit(screen.getByRole("button", { name: "Create Invoice" }).closest("form")!);
    await waitFor(() => expect(created).toHaveBeenCalledOnce());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(post[1].body)).toMatchObject({ clientId: "client-204", title: "Work" });
    for (const [input, init] of fetchMock.mock.calls.filter(
      ([, options]) => options?.method !== "POST",
    )) {
      const url = new URL(String(input), "http://localhost");
      expect(url.pathname).toBe("/api/clients");
      expect(url.searchParams.get("pageSize")).toBe("20");
      expect(url.searchParams.get("sort")).toBe("name");
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
  }, 15000);
  it("finds a later client directly by search and preserves it across empty results and paging", async () => {
    show(<Picker />);
    await screen.findByRole("option", { name: "Client 000" });
    fireEvent.change(screen.getByLabelText("Search clients"), { target: { value: "Client 204" } });
    expect((screen.getByLabelText("Client *") as HTMLSelectElement).disabled).toBe(true);
    await screen.findByRole("option", { name: "Client 204" });
    fireEvent.change(screen.getByLabelText("Client *"), { target: { value: "client-204" } });
    fireEvent.change(screen.getByLabelText("Search clients"), { target: { value: "absent" } });
    await screen.findByText("No clients found. Try another search.");
    expect((screen.getByLabelText("Client *") as HTMLSelectElement).value).toBe("client-204");
    fireEvent.change(screen.getByLabelText("Search clients"), { target: { value: "" } });
    await screen.findByRole("option", { name: "Client 000" });
    fireEvent.click(screen.getByRole("button", { name: "Next clients" }));
    await screen.findByRole("option", { name: "Client 020" });
    expect((screen.getByLabelText("Client *") as HTMLSelectElement).value).toBe("client-204");
    fireEvent.click(screen.getByRole("button", { name: "Previous clients" }));
    await screen.findByRole("option", { name: "Client 000" });
    const before = fetchMock.mock.calls.length;
    await act(() => client.invalidateQueries({ queryKey: clientKeys.lists() }));
    expect(fetchMock.mock.calls.length).toBeGreaterThan(before);
    expect((screen.getByLabelText("Client *") as HTMLSelectElement).value).toBe("client-204");
  });
  it("shows load errors and retries without silently using stale rows", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Unavailable" }, { status: 503 }));
    show(<Picker />);
    await screen.findByText("Could not load clients.");
    expect(screen.queryByRole("option", { name: "Client 000" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry clients" }));
    await screen.findByRole("option", { name: "Client 000" });
  });
  it("surfaces permission denial and does not retry it automatically", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "Forbidden" }, { status: 403 }));
    show(<Picker />);
    await screen.findByText("You do not have permission to view clients.");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(screen.queryByRole("option", { name: "Client 000" })).toBeNull();
  });
  it("loads only when enabled and aborts an in-flight request on unmount", async () => {
    const view = show(<Picker enabled={false} />);
    expect(fetchMock).not.toHaveBeenCalled();
    view.unmount();
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation(
      (_input: RequestInfo | URL, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          signal = init.signal as AbortSignal;
          signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    );
    const active = show(<Picker />);
    await waitFor(() => expect(signal).toBeDefined());
    active.unmount();
    expect(signal?.aborted).toBe(true);
  });
});
