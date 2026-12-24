import "../helpers/match-media";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  fetch: vi.fn(),
  navigate: vi.fn(),
  transitions: [] as Array<{ restore(): void }>,
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("@/utils/auth-client", () => ({
  authClient: { useSession: () => ({ isPending: true, data: null, error: null }) },
}));
vi.mock("@/core/infrastructure/document-navigation", () => ({
  navigateDocument: mocks.navigate,
  reloadDocument: vi.fn(),
}));
vi.mock("@/core/infrastructure/query-transition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/infrastructure/query-transition")>();
  return {
    ...actual,
    beginQueryTransition: () => {
      const transition = actual.beginQueryTransition();
      mocks.transitions.push(transition);
      return transition;
    },
  };
});
vi.mock("nuqs/adapters/next/app", () => ({
  NuqsAdapter: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("@/components/ui/command", () => ({
  Command: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CommandDialog: ({
    children,
    open,
    onOpenChange,
  }: {
    children: ReactNode;
    open: boolean;
    onOpenChange(open: boolean): void;
  }) =>
    open ? (
      <section aria-label="Search dialog">
        {children}
        <button onClick={() => onOpenChange(false)}>Close search</button>
      </section>
    ) : null,
  CommandList: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CommandItem: ({ children, onSelect }: { children: ReactNode; onSelect(): void }) => (
    <div role="option" aria-selected={false} tabIndex={0} onClick={onSelect}>
      {children}
    </div>
  ),
  CommandEmpty: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
import {
  LEGACY_SEARCH_HISTORY_KEY,
  MAX_SEARCH_HISTORY,
  searchHistoryKey,
  useSearchHistory,
} from "@/core/search/history";
import { GlobalSearch } from "@/components/layout/search/GlobalSearch";
import { AuthenticatedQueryProvider } from "@/providers/QueryProvider";
import ClientProviders from "@/providers/ClientProviders";
import { beginQueryTransition } from "@/core/infrastructure/query-transition";

let client: QueryClient;
function Wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
function App({
  user = "A",
  org = "org-a",
  session = "session-a",
}: {
  user?: string;
  org?: string;
  session?: string;
}) {
  return (
    <ClientProviders>
      <AuthenticatedQueryProvider
        identity={{ userId: user, sessionId: session, organizationId: org }}
      >
        <GlobalSearch userId={user} organizationId={org} />
      </AuthenticatedQueryProvider>
    </ClientProviders>
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
const item = (n: number) => ({
  label: `Private client ${n}`,
  href: `/clients/${n}`,
  type: "client" as const,
});
const response = (name: string) =>
  new Response(
    JSON.stringify({
      clients: [{ id: "same-id", name, company: "Private company subtitle" }],
      projects: [],
      tasks: [],
    }),
  );
function open() {
  fireEvent.click(screen.getByText("Search..."));
}
async function selectClient(name: string) {
  open();
  fireEvent.change(screen.getByPlaceholderText("What are you looking for?"), {
    target: { value: "private" },
  });
  await screen.findByText(name);
  fireEvent.click(screen.getByText(name));
  await waitFor(() => expect(mocks.push).toHaveBeenCalled());
}
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.clearAllMocks();
  localStorage.clear();
  mocks.fetch.mockResolvedValue(response("A private client"));
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(async () => {
  cleanup();
  client.clear();
  act(() => {
    for (const transition of mocks.transitions.splice(0).reverse()) transition.restore();
  });
  await Promise.resolve();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("CF-063 private search history", () => {
  it("purges the legacy key at document bootstrap without mounting search", () => {
    localStorage.setItem(LEGACY_SEARCH_HISTORY_KEY, "Old account secret");
    localStorage.setItem("cf_sidebar_collapsed", "1");
    render(
      <ClientProviders>
        <p>Public page</p>
      </ClientProviders>,
    );
    expect(localStorage.getItem(LEGACY_SEARCH_HISTORY_KEY)).toBeNull();
    expect(localStorage.getItem("cf_sidebar_collapsed")).toBe("1");
  });
  it("deletes legacy storage without reading/migrating it and preserves unrelated preferences", () => {
    localStorage.setItem(
      LEGACY_SEARCH_HISTORY_KEY,
      JSON.stringify([
        { label: "Previous account secret", href: "javascript:alert(1)", type: "client" },
      ]),
    );
    localStorage.setItem("cf_sidebar_collapsed", "1");
    const read = vi.spyOn(Storage.prototype, "getItem"),
      write = vi.spyOn(Storage.prototype, "setItem");
    const hook = renderHook(() => useSearchHistory("A", "org-a"), { wrapper: Wrapper });
    expect(hook.result.current.history).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(localStorage.getItem(LEGACY_SEARCH_HISTORY_KEY)).toBeNull();
    expect(localStorage.getItem("cf_sidebar_collapsed")).toBe("1");
  });

  it.each(["{not json", "null", '{"label":"secret"}'])("never parses legacy value %s", (value) => {
    localStorage.setItem(LEGACY_SEARCH_HISTORY_KEY, value);
    render(
      <Wrapper>
        <GlobalSearch userId="B" organizationId="org-b" />
      </Wrapper>,
    );
    open();
    expect(screen.queryByText("Recent")).toBeNull();
    expect(localStorage.getItem(LEGACY_SEARCH_HISTORY_KEY)).toBeNull();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("separates users and organizations even inside one shared query client", async () => {
    const hook = renderHook(({ user, org }) => useSearchHistory(user, org), {
      wrapper: Wrapper,
      initialProps: { user: "A", org: "org-a" },
    });
    act(() => hook.result.current.push(item(1)));
    await waitFor(() => expect(hook.result.current.history).toEqual([item(1)]));
    hook.rerender({ user: "B", org: "org-a" });
    expect(hook.result.current.history).toEqual([]);
    hook.rerender({ user: "A", org: "org-b" });
    expect(hook.result.current.history).toEqual([]);
    act(() => hook.result.current.push(item(2)));
    await waitFor(() => expect(hook.result.current.history).toEqual([item(2)]));
    expect(client.getQueryData(searchHistoryKey("A", "org-a"))).toEqual([item(1)]);
  });

  it("bounds, minimizes and deduplicates entries without browser-storage writes", async () => {
    const write = vi.spyOn(Storage.prototype, "setItem");
    const hook = renderHook(() => useSearchHistory("A", "org-a"), { wrapper: Wrapper });
    act(() => {
      for (let i = 0; i < 8; i++) {
        const fullItem = { ...item(i), subtitle: "Company secret", payload: "Full response" };
        hook.result.current.push(fullItem);
      }
    });
    await waitFor(() => expect(hook.result.current.history).toHaveLength(MAX_SEARCH_HISTORY));
    expect(hook.result.current.history.map((entry) => entry.href)).toEqual(
      [7, 6, 5, 4, 3, 2].map((n) => `/clients/${n}`),
    );
    const fullItem = { ...item(4), label: " x ".repeat(100), subtitle: "Secret subtitle" };
    act(() => hook.result.current.push(fullItem));
    await waitFor(() => expect(hook.result.current.history[0].href).toBe("/clients/4"));
    expect(hook.result.current.history[0].label.length).toBe(160);
    expect(Object.keys(hook.result.current.history[0]).sort()).toEqual(["href", "label", "type"]);
    expect(hook.result.current.history.filter((entry) => entry.href === "/clients/4")).toHaveLength(
      1,
    );
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    "javascript:alert(1)",
    "https://external.test/a",
    "//external.test/a",
    "/\\external.test",
    "/\t/external.test",
    "/clients/" + "x".repeat(1024),
  ])("rejects unsafe or oversized history URL %j", (href) => {
    const hook = renderHook(() => useSearchHistory("A", "org-a"), { wrapper: Wrapper });
    act(() => hook.result.current.push({ ...item(1), href }));
    expect(client.getQueryData(searchHistoryKey("A", "org-a"))).toEqual([]);
  });

  it("does not create a fallback shared history when identity is missing", () => {
    const hook = renderHook(() => useSearchHistory("A"), { wrapper: Wrapper });
    act(() => hook.result.current.push(item(1)));
    expect(hook.result.current.history).toEqual([]);
    expect(client.getQueryData(searchHistoryKey("A"))).toEqual([]);
  });

  it("keeps navigation/history usable when localStorage is disabled", async () => {
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw Error("Storage disabled");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw Error("Storage disabled");
    });
    const hook = renderHook(() => useSearchHistory("A", "org-a"), { wrapper: Wrapper });
    act(() => hook.result.current.push(item(1)));
    await waitFor(() => expect(hook.result.current.history).toEqual([item(1)]));
    act(() => hook.result.current.remove(item(1).href));
    await waitFor(() => expect(hook.result.current.history).toEqual([]));
  });

  it("renders current recent items without their subtitles and removes them without navigating", async () => {
    render(<App />);
    await selectClient("A private client");
    open();
    await screen.findByText("Recent");
    expect(screen.getByText("A private client")).toBeTruthy();
    expect(screen.queryByText("Private company subtitle")).toBeNull();
    const calls = mocks.push.mock.calls.length;
    fireEvent.click(
      screen.getByRole("button", { name: "Remove A private client from recent items" }),
    );
    await waitFor(() => expect(screen.queryByText("A private client")).toBeNull());
    expect(mocks.push).toHaveBeenCalledTimes(calls);
    expect(localStorage.getItem(LEGACY_SEARCH_HISTORY_KEY)).toBeNull();
  });

  it.each([
    { user: "B", org: "org-a", session: "session-a" },
    { user: "A", org: "org-b", session: "session-a" },
    { user: "A", org: "org-a", session: "session-b" },
  ])("does not reveal history after identity change %j", async (next) => {
    const view = render(<App />);
    await selectClient("A private client");
    open();
    await screen.findByText("Recent");
    view.rerender(<App {...next} />);
    expect(screen.queryByText("A private client")).toBeNull();
    open();
    expect(screen.queryByText("Recent")).toBeNull();
    expect(screen.queryByText("A private client")).toBeNull();
  });

  it("drops history on an actual query transition and starts a client-navigated second account empty", async () => {
    const view = render(<App />);
    await selectClient("A private client");
    act(() => beginQueryTransition());
    expect(screen.queryByText("A private client")).toBeNull();
    view.rerender(<App user="B" session="session-b" />);
    act(() => mocks.transitions.at(-1)!.restore());
    open();
    expect(screen.queryByText("Recent")).toBeNull();
    expect(screen.queryByText("A private client")).toBeNull();
  });

  it("starts an equivalent fresh document with no previous recent items", async () => {
    const view = render(<App />);
    await selectClient("A private client");
    view.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    render(<App />);
    open();
    expect(screen.queryByText("Recent")).toBeNull();
    expect(screen.queryByText("A private client")).toBeNull();
  });

  it("ignores a superseded search whose response body finishes late", async () => {
    const body = deferred<unknown>(),
      json = vi.fn(() => body.promise);
    mocks.fetch
      .mockResolvedValueOnce({ ok: true, json })
      .mockResolvedValueOnce(response("Current result"));
    render(<App />);
    open();
    fireEvent.change(screen.getByPlaceholderText("What are you looking for?"), {
      target: { value: "older" },
    });
    await waitFor(() => expect(json).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByPlaceholderText("What are you looking for?"), {
      target: { value: "newer" },
    });
    await screen.findByText("Current result");
    await act(async () =>
      body.resolve({
        clients: [{ id: "old", name: "Old response secret", company: null }],
        projects: [],
        tasks: [],
      }),
    );
    expect(screen.queryByText("Old response secret")).toBeNull();
    expect(screen.getByText("Current result")).toBeTruthy();
  });

  it("cancels a transition's debounce before a request can start", async () => {
    render(<App />);
    open();
    fireEvent.change(screen.getByPlaceholderText("What are you looking for?"), {
      target: { value: "private" },
    });
    act(() => beginQueryTransition());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("aborts and ignores an old scope's delayed search even if the transport ignores the abort", async () => {
    const delayed = deferred<Response>();
    mocks.fetch.mockReturnValue(delayed.promise);
    const view = render(<App />);
    open();
    fireEvent.change(screen.getByPlaceholderText("What are you looking for?"), {
      target: { value: "private" },
    });
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
    const signal = mocks.fetch.mock.calls[0][1].signal as AbortSignal;
    view.rerender(<App user="B" session="session-b" />);
    expect(signal.aborted).toBe(true);
    open();
    await act(async () => delayed.resolve(response("Late A secret")));
    expect(screen.queryByText("Late A secret")).toBeNull();
    expect(screen.queryByText("Recent")).toBeNull();
  });

  it("cancels pending search work before a cookie transition", async () => {
    const delayed = deferred<Response>();
    mocks.fetch.mockReturnValue(delayed.promise);
    render(<App />);
    open();
    fireEvent.change(screen.getByPlaceholderText("What are you looking for?"), {
      target: { value: "private" },
    });
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
    const signal = mocks.fetch.mock.calls[0][1].signal as AbortSignal;
    act(() => beginQueryTransition());
    expect(signal.aborted).toBe(true);
    await act(async () => delayed.resolve(response("Late A secret")));
    expect(screen.queryByText("Late A secret")).toBeNull();
  });
});
