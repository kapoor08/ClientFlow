import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { fetchInvoices } from "@/core/invoices/repository";
import { useInvoices } from "@/core/invoices/useCase";
import { buildPaginationMeta } from "@/utils/pagination";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("CF-101 browser invoice list pagination", () => {
  it("serializes every supported filter and preserves the AbortSignal and envelope", async () => {
    const response = { invoices: [], pagination: buildPaginationMeta(0, 2, 3) };
    const fetch = vi.fn().mockResolvedValue(Response.json(response));
    vi.stubGlobal("fetch", fetch);
    const controller = new AbortController();
    const params = {
      page: 2,
      pageSize: 3,
      q: "a & b",
      status: "draft",
      clientId: "client",
      sort: "number",
      order: "asc",
      dateFrom: "2026-12-01",
      dateTo: "2026-12-02",
    } as const;
    expect(await fetchInvoices(params, { signal: controller.signal })).toEqual(response);
    const [input, init] = fetch.mock.calls[0];
    const query = new URL(input, "http://localhost").searchParams;
    expect(Object.fromEntries(query)).toEqual(
      Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)])),
    );
    expect(init.signal).toBe(controller.signal);
  });
  it("uses page and filter specific cache entries and exposes pagination to consumers", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const fetch = vi.fn(async (input: string) => {
      const query = new URL(input, "http://localhost").searchParams;
      const page = Number(query.get("page") ?? 1);
      return Response.json({
        invoices: [{ id: `${query.get("q")}-${page}` }],
        pagination: buildPaginationMeta(4, page, 2),
      });
    });
    vi.stubGlobal("fetch", fetch);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, rerender, unmount } = renderHook(
      ({ page, q }) => useInvoices({ page, pageSize: 2, q }),
      { wrapper, initialProps: { page: 1, q: "a" } },
    );
    await waitFor(() => expect(result.current.data?.invoices[0].id).toBe("a-1"));
    expect(result.current.data?.pagination.hasNextPage).toBe(true);
    rerender({ page: 2, q: "a" });
    await waitFor(() => expect(result.current.data?.invoices[0].id).toBe("a-2"));
    expect(result.current.data?.pagination.hasNextPage).toBe(false);
    rerender({ page: 2, q: "b" });
    await waitFor(() => expect(result.current.data?.invoices[0].id).toBe("b-2"));
    expect(client.getQueryCache().getAll()).toHaveLength(3);
    unmount();
    client.clear();
  });
});
