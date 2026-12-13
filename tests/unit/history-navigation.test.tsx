import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useCursorQuery } from "@/core/infrastructure/use-cursor-query";
import { HistoryPager } from "@/components/shared/HistoryPager";

function fixture() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    client,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  };
}
describe("CF-055 bounded history navigation", () => {
  it("fetches one window, releases inactive pages and resets resource scope", async () => {
    const f = fixture();
    const query = vi.fn(async (cursor: string | null) => ({
      rows: [cursor ?? "latest"],
      pageInfo: { hasMore: !cursor, nextCursor: cursor ? null : "older" },
    }));
    const hook = renderHook(
      ({ id }) => useCursorQuery({ queryKey: ["history", id], queryFn: query }),
      { wrapper: f.wrapper, initialProps: { id: "a" } },
    );
    await waitFor(() => expect(hook.result.current.data?.rows).toEqual(["latest"]));
    act(() => hook.result.current.older());
    await waitFor(() => expect(hook.result.current.data?.rows).toEqual(["older"]));
    await waitFor(() => expect(f.client.getQueryCache().getAll()).toHaveLength(1));
    expect(hook.result.current.isOlder).toBe(true);
    hook.rerender({ id: "b" });
    await waitFor(() => expect(hook.result.current.data?.rows).toEqual(["latest"]));
    expect(query.mock.calls.at(-1)).toEqual([null, expect.any(AbortSignal)]);
    hook.unmount();
    f.client.clear();
  });
  it("polls only the latest window and stops polling older history", async () => {
    focusManager.setFocused(true);
    const f = fixture();
    const query = vi.fn(async (cursor: string | null) => ({
      pageInfo: { hasMore: !cursor, nextCursor: cursor ? null : "older" },
    }));
    const hook = renderHook(
      () => useCursorQuery({ queryKey: ["poll"], queryFn: query, refreshMs: 20 }),
      { wrapper: f.wrapper },
    );
    await waitFor(() => expect(query.mock.calls.length).toBeGreaterThanOrEqual(2));
    act(() => hook.result.current.older());
    await waitFor(() =>
      expect(hook.result.current.isSuccess && hook.result.current.isOlder).toBe(true),
    );
    const calls = query.mock.calls.length;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 70));
    });
    expect(query.mock.calls).toHaveLength(calls);
    act(() => hook.result.current.latest());
    await waitFor(() =>
      expect(hook.result.current.isSuccess && !hook.result.current.isOlder).toBe(true),
    );
    expect(query.mock.calls.length).toBeGreaterThan(calls);
    hook.unmount();
    f.client.clear();
    focusManager.setFocused(undefined);
  });
  it("provides explicit navigation and retry controls", () => {
    const older = vi.fn(),
      newer = vi.fn(),
      latest = vi.fn(),
      retry = vi.fn();
    const { rerender } = render(
      <HistoryPager
        pageInfo={{ hasMore: true, nextCursor: "next" }}
        isOlder
        onOlder={older}
        onNewer={newer}
        onLatest={latest}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Older entries" }));
    expect(older).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Newer entries" }));
    expect(newer).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Latest entries" }));
    expect(latest).toHaveBeenCalledOnce();
    rerender(
      <HistoryPager
        isOlder
        error
        onOlder={older}
        onNewer={newer}
        onLatest={latest}
        onRetry={retry}
      />,
    );
    fireEvent.click(screen.getByText("Try again"));
    expect(retry).toHaveBeenCalledOnce();
  });
});
