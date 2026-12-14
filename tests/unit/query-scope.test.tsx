import "../helpers/match-media";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  navigate: vi.fn(),
  reload: vi.fn(),
  signOut: vi.fn(),
  fetch: vi.fn(),
  transitions: [] as Array<{ restore(): void }>,
  workspace: undefined as string | undefined,
}));
vi.mock("@/core/infrastructure/workspace-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/infrastructure/workspace-fetch")>()),
  getDocumentWorkspaceId: () => mocks.workspace,
}));
vi.mock("@/utils/auth-client", () => ({
  authClient: { useSession: mocks.session, signOut: mocks.signOut },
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
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => children,
  DropdownMenuLabel: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  DropdownMenuSeparator: () => null,
  DropdownMenuItem: ({
    children,
    onClick,
    disabled,
  }: {
    children: ReactNode;
    onClick(): void;
    disabled: boolean;
  }) => (
    <button disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
}));
import ClientProviders from "@/providers/ClientProviders";
import { AuthenticatedQueryProvider, type QueryIdentity } from "@/providers/QueryProvider";
import {
  beginQueryTransition,
  queryTransitionSnapshot,
} from "@/core/infrastructure/query-transition";
import { OrgSwitcher } from "@/components/layout/app/OrgSwitcher";
import { signOutUser } from "@/core/auth/repository";
import { clientKeys } from "@/core/clients/useCase";
import { useProjectFiles, fileKeys } from "@/core/files/useCase";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
const identity = { userId: "owner", sessionId: "session-a", organizationId: "org-a" };
const key = clientKeys.list({ search: "same", page: 1 });
let observed: QueryClient[];
let roots: QueryClient[];
function RootProbe() {
  const client = useQueryClient();
  if (!roots.includes(client)) roots.push(client);
  return null;
}
function View({ query }: { query: () => Promise<string> }) {
  const client = useQueryClient();
  if (!observed.includes(client)) observed.push(client);
  const result = useQuery({ queryKey: key, queryFn: query });
  return <p>{result.data ?? "Loading tenant"}</p>;
}
function Scope({
  scope = identity,
  query,
  children,
}: {
  scope?: QueryIdentity;
  query: () => Promise<string>;
  children?: ReactNode;
}) {
  return (
    <ClientProviders>
      <RootProbe />
      <AuthenticatedQueryProvider identity={scope}>
        <View query={query} />
        {children}
      </AuthenticatedQueryProvider>
    </ClientProviders>
  );
}
beforeEach(() => {
  observed = [];
  roots = [];
  mocks.workspace = undefined;
  vi.clearAllMocks();
  mocks.session.mockReturnValue({ isPending: true, data: null, error: null });
  mocks.fetch.mockResolvedValue(new Response("{}"));
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(async () => {
  cleanup();
  act(() => {
    for (const transition of mocks.transitions.splice(0).reverse()) transition.restore();
  });
  await Promise.resolve();
  vi.unstubAllGlobals();
});

describe("CF-061 isolated session/workspace query namespaces", () => {
  it("keeps the real light-theme provider inside the query boundary", () => {
    const { container } = render(
      <ClientProviders nonce="merge-test-nonce">
        <RootProbe />
        <span>Workspace content</span>
      </ClientProviders>,
    );
    expect(container.querySelector("script")).not.toBeNull();
    expect(document.documentElement).toHaveClass("light");
    expect(roots).toHaveLength(1);
    expect(screen.getByText("Workspace content")).toBeInTheDocument();
  });

  it("CF-070 aborts actual HTTP reads across identities and excludes transport-ignored late data", async () => {
    const first = deferred<Response>(),
      second = deferred<Response>();
    mocks.fetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    function Files() {
      const files = useProjectFiles("same-project");
      return <p>{files.data?.[0]?.fileName ?? "Loading private files"}</p>;
    }
    const page = render(
      <Scope query={async () => "Context A"}>
        <Files />
      </Scope>,
    );
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
    const oldSignal = mocks.fetch.mock.calls[0][1].signal as AbortSignal;
    page.rerender(
      <Scope scope={{ ...identity, organizationId: "org-b" }} query={async () => "Context B"}>
        <Files />
      </Scope>,
    );
    await waitFor(() => expect(oldSignal.aborted).toBe(true));
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2));
    await act(async () =>
      second.resolve(
        new Response(JSON.stringify({ files: [{ id: "B", fileName: "B private file" }] })),
      ),
    );
    await screen.findByText("B private file");
    await act(async () =>
      first.resolve(
        new Response(JSON.stringify({ files: [{ id: "A", fileName: "A retired private file" }] })),
      ),
    );
    expect(screen.queryByText("A retired private file")).toBeNull();
    expect(screen.getByText("B private file")).toBeInTheDocument();
    expect(observed[0].getQueryData(fileKeys.byProject("same-project"))).toBeUndefined();
    expect(observed[1].getQueryData(fileKeys.byProject("same-project"))).toEqual([
      { id: "B", fileName: "B private file" },
    ]);
  });
  it("preserves cache reuse during navigation within an unchanged identity", async () => {
    const first = vi.fn(async () => "A clients"),
      next = vi.fn(async () => "Unneeded fetch");
    const page = render(<Scope query={first} />);
    await screen.findByText("A clients");
    page.rerender(<Scope query={next} />);
    expect(screen.getByText("A clients")).toBeTruthy();
    expect(observed).toHaveLength(1);
    expect(next).not.toHaveBeenCalled();
  });
  it("never reuses the same list/filter cache across A, B, then A again", async () => {
    const queryA = vi.fn(async () => "Org A private client"),
      b = deferred<string>();
    const page = render(<Scope query={queryA} />);
    await screen.findByText("Org A private client");
    const original = observed[0];
    original.setQueryData(clientKeys.detail("same-id"), "A detail");
    page.rerender(
      <Scope scope={{ ...identity, organizationId: "org-b" }} query={() => b.promise} />,
    );
    expect(screen.queryByText("Org A private client")).toBeNull();
    expect(screen.getByText("Loading tenant")).toBeTruthy();
    expect(observed[1]).not.toBe(original);
    expect(observed[1].getQueryData(clientKeys.detail("same-id"))).toBeUndefined();
    await act(async () => b.resolve("Org B private client"));
    await screen.findByText("Org B private client");
    page.rerender(<Scope query={queryA} />);
    expect(screen.queryByText("Org B private client")).toBeNull();
    await screen.findByText("Org A private client");
    expect(observed[2]).not.toBe(original);
    expect(queryA).toHaveBeenCalledTimes(2);
  });

  it.each([
    { ...identity, userId: "another-user" },
    { ...identity, sessionId: "session-b" },
  ])("isolates changed identity %j", async (next) => {
    const page = render(<Scope query={async () => "Old identity"} />);
    await screen.findByText("Old identity");
    page.rerender(<Scope scope={next} query={async () => "New identity"} />);
    expect(screen.queryByText("Old identity")).toBeNull();
    await screen.findByText("New identity");
    expect(observed[1]).not.toBe(observed[0]);
  });

  it("fences a delayed query even when its transport ignores cancellation", async () => {
    const delayed = deferred<string>(),
      started = vi.fn(() => delayed.promise);
    const page = render(<Scope query={started} />);
    await waitFor(() => expect(started).toHaveBeenCalledOnce());
    const old = observed[0];
    page.rerender(
      <Scope scope={{ ...identity, organizationId: "org-b" }} query={async () => "B clients"} />,
    );
    await screen.findByText("B clients");
    await act(async () => delayed.resolve("Late A clients"));
    expect(screen.queryByText("Late A clients")).toBeNull();
    expect(observed[1].getQueryData(key)).toBe("B clients");
    expect(old.getQueryData(key)).toBeUndefined();
  });

  it("contains late mutation callbacks that explicitly refill their old cache", async () => {
    const delayed = deferred<string>();
    function Editor() {
      const client = useQueryClient();
      const mutation = useMutation({
        mutationFn: () => delayed.promise,
        onSuccess: (data) => client.setQueryData(key, data),
      });
      return <button onClick={() => mutation.mutate()}>Save A</button>;
    }
    const page = render(
      <Scope query={async () => "A clients"}>
        <Editor />
      </Scope>,
    );
    await screen.findByText("A clients");
    fireEvent.click(screen.getByText("Save A"));
    await act(async () => {
      await Promise.resolve();
    });
    page.rerender(
      <Scope scope={{ ...identity, organizationId: "org-b" }} query={async () => "B clients"} />,
    );
    await screen.findByText("B clients");
    await act(async () => delayed.resolve("Late A mutation"));
    expect(observed[1].getQueryData(key)).toBe("B clients");
    expect(screen.queryByText("Late A mutation")).toBeNull();
  });

  it("clears caches and hides the tree before a switch; rejection remounts fresh caches", async () => {
    const response = deferred<Response>();
    mocks.fetch.mockReturnValue(response.promise);
    const orgs = [
      { id: "org-a", name: "Alpha", roleKey: "owner", logoUrl: null },
      { id: "org-b", name: "Beta", roleKey: "client", logoUrl: null },
    ];
    render(
      <Scope query={async () => "A clients"}>
        <OrgSwitcher orgs={orgs} activeOrgId="org-a" />
      </Scope>,
    );
    await screen.findByText("A clients");
    const old = observed[0];
    const root = roots[0];
    root.setQueryData(["private-root-history"], "old root");
    fireEvent.click(screen.getByText("Beta"));
    expect(screen.queryByText("A clients")).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(old.getQueryCache().getAll()).toHaveLength(0);
    expect(root.getQueryCache().getAll()).toHaveLength(0);
    await act(async () => response.resolve(new Response('{"error":"Denied"}', { status: 403 })));
    await screen.findByText("A clients");
    expect(observed.at(-1)).not.toBe(old);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("keeps the old tree blocked until the successful switch gets a fresh document", async () => {
    render(
      <Scope query={async () => "A clients"}>
        <OrgSwitcher
          orgs={[
            { id: "org-a", name: "Alpha", roleKey: "owner", logoUrl: null },
            { id: "org-b", name: "Beta", roleKey: "client", logoUrl: null },
          ]}
          activeOrgId="org-a"
        />
      </Scope>,
    );
    await screen.findByText("A clients");
    fireEvent.click(screen.getByText("Beta"));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/client-portal"));
    expect(queryTransitionSnapshot().blocked).toBe(true);
    expect(screen.queryByText("A clients")).toBeNull();
  });

  it("reloads on an ambiguous switch instead of restoring a potentially changed cookie", async () => {
    mocks.fetch.mockRejectedValue(new Error("Response lost"));
    render(
      <Scope query={async () => "A clients"}>
        <OrgSwitcher
          orgs={[
            { id: "org-a", name: "Alpha", roleKey: "owner", logoUrl: null },
            { id: "org-b", name: "Beta", roleKey: "owner", logoUrl: null },
          ]}
          activeOrgId="org-a"
        />
      </Scope>,
    );
    await screen.findByText("A clients");
    fireEvent.click(screen.getByText("Beta"));
    await waitFor(() => expect(mocks.reload).toHaveBeenCalled());
    expect(queryTransitionSnapshot().blocked).toBe(true);
  });

  it("discards on sign-out success and restores fresh scopes on explicit rejection", async () => {
    render(<Scope query={async () => "A clients"} />);
    await screen.findByText("A clients");
    const old = observed[0];
    mocks.signOut.mockResolvedValue({ error: { message: "Denied" } });
    await act(async () => {
      await expect(signOutUser()).rejects.toThrow("Denied");
    });
    await screen.findByText("A clients");
    expect(observed.at(-1)).not.toBe(old);
    mocks.signOut.mockResolvedValue({ data: { success: true } });
    await act(async () => {
      await signOutUser();
    });
    expect(mocks.navigate).toHaveBeenCalledWith("/auth/sign-in");
    expect(screen.queryByText("A clients")).toBeNull();
  });

  it.each([
    { data: null, error: null },
    { data: { user: { id: "another-user" }, session: { id: "session-a" } }, error: null },
    { data: { user: { id: "owner" }, session: { id: "replaced-session" } }, error: null },
    { data: null, error: { status: 401 } },
    { data: null, error: { status: 403 } },
  ])("blocks a verified session loss/change %j", async (result) => {
    const page = render(<Scope query={async () => "A clients"} />);
    await screen.findByText("A clients");
    mocks.session.mockReturnValue({ isPending: false, ...result });
    page.rerender(<Scope query={async () => "A clients"} />);
    expect(screen.queryByText("A clients")).toBeNull();
    expect(mocks.reload).toHaveBeenCalled();
  });

  it("does not reinterpret a transient session-check network error as a new identity", async () => {
    mocks.session.mockReturnValue({ isPending: false, data: null, error: { status: 503 } });
    render(<Scope query={async () => "A clients"} />);
    await screen.findByText("A clients");
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(queryTransitionSnapshot().blocked).toBe(false);
  });

  it("blocks metadata/workspace mismatches even outside the protected layout", async () => {
    mocks.workspace = "org-a";
    const page = render(<Scope query={async () => "A clients"} />);
    await screen.findByText("A clients");
    const queryB = vi.fn(async () => "B clients");
    page.rerender(<Scope scope={{ ...identity, organizationId: "org-b" }} query={queryB} />);
    expect(screen.queryByText("A clients")).toBeNull();
    expect(screen.queryByText("B clients")).toBeNull();
    expect(queryB).not.toHaveBeenCalled();
    expect(mocks.reload).toHaveBeenCalled();
  });

  it("keeps private UI blocked after an ambiguous logout response", async () => {
    render(<Scope query={async () => "A clients"} />);
    await screen.findByText("A clients");
    mocks.signOut.mockRejectedValue(new Error("Response lost"));
    await act(async () => {
      await expect(signOutUser()).rejects.toThrow("Response lost");
    });
    expect(screen.queryByText("A clients")).toBeNull();
    expect(mocks.reload).toHaveBeenCalled();
    expect(queryTransitionSnapshot().blocked).toBe(true);
  });

  it.each([401, 403])("does not restore private caches after logout status %s", async (status) => {
    render(<Scope query={async () => "A clients"} />);
    await screen.findByText("A clients");
    mocks.signOut.mockResolvedValue({ error: { status, message: "Session unavailable" } });
    await act(async () => {
      try {
        await signOutUser();
      } catch {
        /* 403 deliberately reports failure */
      }
    });
    expect(screen.queryByText("A clients")).toBeNull();
    expect(queryTransitionSnapshot().blocked).toBe(true);
    if (status === 401) expect(mocks.navigate).toHaveBeenCalledWith("/auth/sign-in");
    else expect(mocks.reload).toHaveBeenCalled();
  });

  it("survives Strict Mode effect replay and clears truly unmounted caches", async () => {
    const page = render(
      <StrictMode>
        <Scope query={async () => "A clients"} />
      </StrictMode>,
    );
    await screen.findByText("A clients");
    expect(observed.at(-1)!.getQueryData(key)).toBe("A clients");
    page.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(observed.at(-1)!.getQueryCache().getAll()).toHaveLength(0);
  });

  it("prevents duplicate concurrent transitions and ignores stale rollback handles", () => {
    const first = beginQueryTransition();
    expect(() => beginQueryTransition()).toThrow("already in progress");
    first.restore();
    const second = beginQueryTransition();
    first.restore();
    expect(queryTransitionSnapshot().blocked).toBe(true);
    second.restore();
  });
});
