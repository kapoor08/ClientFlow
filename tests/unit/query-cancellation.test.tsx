import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useProjectFiles, fileKeys } from "@/core/files/useCase";
import { useTasks } from "@/core/tasks/useCase";
import { useTaskComments, taskDetailKeys } from "@/core/task-detail/useCase";
let client: QueryClient;
let requests: { url: string; signal: AbortSignal; resolve: (response: Response) => void }[];
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const response = (value: unknown) => new Response(JSON.stringify(value));
beforeEach(() => {
  requests = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve) =>
          requests.push({ url, signal: init.signal as AbortSignal, resolve }),
        ),
    ),
  );
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});
describe("CF-070 TanStack query transport cancellation", () => {
  it("aborts a project-file request on unmount and rejects its late response", async () => {
    const hook = renderHook(() => useProjectFiles("project"), { wrapper });
    await waitFor(() => expect(requests).toHaveLength(1));
    hook.unmount();
    expect(requests[0].signal.aborted).toBe(true);
    await act(async () =>
      requests[0].resolve(response({ files: [{ id: "old", fileName: "Old file" }] })),
    );
    expect(client.getQueryData(fileKeys.byProject("project"))).toBeUndefined();
  });
  it("cancels a current request explicitly and gives refetch a new live signal", async () => {
    const hook = renderHook(() => useProjectFiles("project"), { wrapper });
    await waitFor(() => expect(requests).toHaveLength(1));
    await act(async () => client.cancelQueries({ queryKey: fileKeys.byProject("project") }));
    expect(requests[0].signal.aborted).toBe(true);
    act(() => {
      void hook.result.current.refetch();
    });
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1].signal).not.toBe(requests[0].signal);
    expect(requests[1].signal.aborted).toBe(false);
    // Track data before settlement, as a rendered consumer does. Reading only
    // refetch until after success opts this observer out of data notifications.
    expect(hook.result.current.data).toBeUndefined();
    await act(async () =>
      requests[1].resolve(response({ files: [{ id: "new", fileName: "Current file" }] })),
    );
    await waitFor(() => expect(hook.result.current.data?.[0].fileName).toBe("Current file"));
    await act(async () =>
      requests[0].resolve(response({ files: [{ id: "old", fileName: "Retired file" }] })),
    );
    expect(hook.result.current.data?.[0].fileName).toBe("Current file");
    expect(hook.result.current.isError).toBe(false);
  });
  it("aborts old task-filter transports and preserves the new filter's response", async () => {
    const hook = renderHook(({ projectId }) => useTasks({ projectId }), {
      wrapper,
      initialProps: { projectId: "A" },
    });
    await waitFor(() => expect(requests).toHaveLength(1));
    hook.rerender({ projectId: "B" });
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[0].signal.aborted).toBe(true);
    expect(requests[1].url).toContain("projectId=B");
    await act(async () => requests[1].resolve(response({ tasks: [{ id: "B", title: "B task" }] })));
    await waitFor(() => expect(hook.result.current.data?.tasks[0].title).toBe("B task"));
    await act(async () => requests[0].resolve(response({ tasks: [{ id: "A", title: "A task" }] })));
    expect(hook.result.current.data?.tasks[0].title).toBe("B task");
  });
  it("threads cursor-window cancellation through the history repository", async () => {
    const hook = renderHook(() => useTaskComments("task"), { wrapper });
    await waitFor(() => expect(requests).toHaveLength(1));
    await act(async () =>
      requests[0].resolve(
        response({ comments: [], pageInfo: { hasMore: true, nextCursor: "older" } }),
      ),
    );
    await waitFor(() => expect(hook.result.current.data?.pageInfo.nextCursor).toBe("older"));
    act(() => hook.result.current.older());
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1].url).toContain("cursor=older");
    act(() => hook.result.current.latest());
    await waitFor(() => expect(requests[1].signal.aborted).toBe(true));
    await act(async () =>
      requests[1].resolve(
        response({ comments: [{ id: "old" }], pageInfo: { hasMore: false, nextCursor: null } }),
      ),
    );
    expect(
      client.getQueryData([...taskDetailKeys.comments("task"), "history", "older"]),
    ).toBeUndefined();
    expect(hook.result.current.isOlder).toBe(false);
  });
});
