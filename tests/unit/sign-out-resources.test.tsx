import "../helpers/match-media";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => ({
  signOut: vi.fn(),
  navigate: vi.fn(),
  reload: vi.fn(),
  refresh: vi.fn(),
  transitions: [] as Array<{ restore(): void }>,
}));
vi.mock("@/utils/auth-client", () => ({
  authClient: {
    signOut: mocks.signOut,
    useSession: () => ({ isPending: true, data: null, error: null }),
  },
}));
vi.mock("@/core/infrastructure/document-navigation", () => ({
  navigateDocument: mocks.navigate,
  reloadDocument: mocks.reload,
}));
vi.mock("@/core/infrastructure/query-transition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/infrastructure/query-transition")>();
  return {
    ...actual,
    beginQueryTransition: () => {
      const handle = actual.beginQueryTransition();
      mocks.transitions.push(handle);
      return handle;
    },
  };
});
vi.mock("nuqs/adapters/next/app", () => ({
  NuqsAdapter: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/server/actions/support", () => ({ replyToTicketAction: vi.fn() }));
import { useNotificationStream, notificationKeys } from "@/core/notifications/useCase";
import { TicketThread } from "@/components/support/TicketThread";
import { AuthenticatedQueryProvider } from "@/providers/QueryProvider";
import ClientProviders from "@/providers/ClientProviders";
import { signOutUser } from "@/core/auth/repository";
import {
  beginQueryTransition,
  registerTransitionCleanup,
  registerQueryClient,
} from "@/core/infrastructure/query-transition";

type Handler = (event: { data: string }) => void;
const streams: Stream[] = [];
let failures = 0;
class Stream {
  onmessage: Handler | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor(readonly url: string) {
    if (failures-- > 0) throw Error("Constructor unavailable");
    streams.push(this);
  }
}
const key = ["clients", "list", { search: "same", page: 1 }];
let clients: QueryClient[];
function Notifications() {
  useNotificationStream();
  return null;
}
function Account({ user }: { user: string }) {
  const client = useQueryClient();
  if (!clients.includes(client)) clients.push(client);
  useNotificationStream();
  const result = useQuery({ queryKey: key, queryFn: async () => `${user} private client` });
  return (
    <>
      <p>{result.data ?? "Loading account"}</p>
      <TicketThread
        ticketId="same-ticket"
        isClosed
        initialMessages={[
          {
            id: "same-message",
            body: `${user} private message`,
            authorName: user,
            authorRole: "user",
            createdAt: new Date("2026-12-01T00:00:00Z"),
          },
        ]}
      />
    </>
  );
}
function App({ user }: { user: string }) {
  return (
    <ClientProviders>
      <AuthenticatedQueryProvider
        identity={{ userId: user, sessionId: `${user}-session`, organizationId: "same-org" }}
      >
        <Account user={user} />
      </AuthenticatedQueryProvider>
    </ClientProviders>
  );
}
function rawNotifications(client = new QueryClient()) {
  return render(
    <QueryClientProvider client={client}>
      <Notifications />
    </QueryClientProvider>,
  );
}
const message = { data: JSON.stringify({ type: "new_notification" }) };
beforeEach(() => {
  clients = [];
  streams.length = 0;
  failures = 0;
  vi.clearAllMocks();
  vi.stubGlobal("EventSource", Stream);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  mocks.signOut.mockResolvedValue({ data: { success: true } });
});
afterEach(async () => {
  cleanup();
  act(() => {
    for (const handle of mocks.transitions.splice(0).reverse()) handle.restore();
  });
  await Promise.resolve();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("CF-062 logout and private resource retirement", () => {
  it("closes both streams before logout and isolates a different account through client navigation", async () => {
    const view = render(<App user="A" />);
    await screen.findByText("A private client");
    expect(screen.getByText("A private message")).toBeTruthy();
    expect(streams).toHaveLength(2);
    const old = [...streams],
      notification = old.find((source) => source.url.includes("/notifications/"))!,
      ticket = old.find((source) => source.url.includes("/support/"))!;
    const oldMessage = notification.onmessage!,
      oldError = notification.onerror!,
      ticketMessage = ticket.onmessage!;
    const oldClient = clients[0],
      invalidationA = vi.spyOn(oldClient, "invalidateQueries");
    mocks.signOut.mockImplementation(async () => {
      for (const source of old) expect(source.close).toHaveBeenCalledOnce();
      return { data: { success: true } };
    });
    await act(async () => {
      await signOutUser();
    });
    expect(mocks.navigate).toHaveBeenCalledWith("/auth/sign-in");
    expect(screen.queryByText("A private client")).toBeNull();
    expect(oldClient.getQueryCache().getAll()).toHaveLength(0);
    // Deliberately keep the root mounted: this is client navigation, even though
    // production logout also requires a fresh document as defense in depth.
    view.rerender(<App user="B" />);
    act(() => mocks.transitions.at(-1)!.restore());
    await screen.findByText("B private client");
    expect(screen.getByText("B private message")).toBeTruthy();
    expect(clients.at(-1)).not.toBe(oldClient);
    expect(streams).toHaveLength(4);
    const current = clients.at(-1)!,
      invalidationB = vi.spyOn(current, "invalidateQueries");
    act(() => {
      oldMessage(message);
      oldError();
      ticketMessage({
        data: JSON.stringify({
          id: "late-A",
          body: "Late A secret",
          authorName: "A",
          authorRole: "user",
          createdAt: "2026-12-01T00:00:01Z",
        }),
      });
    });
    expect(invalidationA).not.toHaveBeenCalled();
    expect(invalidationB).not.toHaveBeenCalled();
    expect(screen.queryByText("Late A secret")).toBeNull();
    expect(current.getQueryData(key)).toBe("B private client");
    const nextNotification = streams.find(
      (source) => !old.includes(source) && source.url.includes("/notifications/"),
    )!;
    const nextTicket = streams.find(
      (source) => !old.includes(source) && source.url.includes("/support/"),
    )!;
    act(() => nextNotification.onmessage!(message));
    expect(invalidationB).toHaveBeenCalledWith({ queryKey: notificationKeys.list() });
    act(() =>
      nextTicket.onmessage!({
        data: JSON.stringify({
          id: "live-B",
          body: "B live message",
          authorName: "B",
          authorRole: "user",
          createdAt: "2026-12-01T00:00:01Z",
        }),
      }),
    );
    expect(screen.getByText("B live message")).toBeTruthy();
  });

  it("cancels pending notification backoff and rejects already queued callbacks at retirement", async () => {
    vi.useFakeTimers();
    const client = new QueryClient(),
      invalidation = vi.spyOn(client, "invalidateQueries");
    rawNotifications(client);
    expect(streams).toHaveLength(1);
    const error = streams[0].onerror!,
      lateMessage = streams[0].onmessage!;
    act(() => error());
    expect(streams[0].close).toHaveBeenCalledOnce();
    act(() => beginQueryTransition());
    act(() => {
      error();
      lateMessage(message);
    });
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect(streams).toHaveLength(1);
    expect(invalidation).not.toHaveBeenCalled();
  });

  it("keeps one retry per failed source and fences callbacks from replaced sources", async () => {
    vi.useFakeTimers();
    const client = new QueryClient(),
      invalidation = vi.spyOn(client, "invalidateQueries");
    rawNotifications(client);
    const old = streams[0],
      error = old.onerror!,
      late = old.onmessage!;
    act(() => {
      error();
      error();
    });
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(streams).toHaveLength(2);
    act(() => {
      error();
      late(message);
    });
    expect(invalidation).not.toHaveBeenCalled();
    act(() => streams[1].onmessage!(message));
    expect(invalidation).toHaveBeenCalledOnce();
    act(() => streams[1].onerror!());
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(streams).toHaveLength(3); // a valid message resets the backoff
  });

  it("does not open streams mounted during a blocked transition", () => {
    act(() => beginQueryTransition());
    rawNotifications();
    render(<TicketThread ticketId="same-ticket" initialMessages={[]} isClosed />);
    expect(streams).toHaveLength(0);
  });

  it("cleans ordinary unmounts and does not reconnect from their saved error handlers", async () => {
    vi.useFakeTimers();
    const view = rawNotifications();
    const error = streams[0].onerror!;
    view.unmount();
    act(() => error());
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect(streams).toHaveLength(1);
    expect(streams[0].onmessage).toBeNull();
    expect(streams[0].onerror).toBeNull();
    expect(streams[0].close).toHaveBeenCalledOnce();
  });

  it("releases all resources and cache entries even if one disposer throws", () => {
    const client = new QueryClient();
    client.setQueryData(key, "A private client");
    const unregister = registerQueryClient(client);
    const bad = registerTransitionCleanup(() => {
      throw Error("Broken cleanup");
    });
    const stop = vi.fn(),
      good = registerTransitionCleanup(stop);
    expect(() => beginQueryTransition()).not.toThrow();
    expect(stop).toHaveBeenCalledOnce();
    expect(client.getQueryCache().getAll()).toHaveLength(0);
    bad();
    good();
    unregister();
    expect(stop).toHaveBeenCalledOnce();
  });

  it("retries constructor failures while active but never after logout", async () => {
    vi.useFakeTimers();
    failures = 1;
    rawNotifications();
    expect(streams).toHaveLength(0);
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(streams).toHaveLength(1);
    act(() => beginQueryTransition());
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect(streams).toHaveLength(1);
    expect(streams[0].close).toHaveBeenCalledOnce();
  });

  it("restores new streams and fresh caches after an explicit logout rejection", async () => {
    render(<App user="A" />);
    await screen.findByText("A private client");
    const old = [...streams],
      oldClient = clients[0];
    mocks.signOut.mockResolvedValue({ error: { status: 400, message: "Rejected" } });
    await act(async () => {
      await expect(signOutUser()).rejects.toThrow("Rejected");
    });
    await screen.findByText("A private client");
    expect(streams).toHaveLength(4);
    for (const source of old) expect(source.close).toHaveBeenCalledOnce();
    expect(clients.at(-1)).not.toBe(oldClient);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});
