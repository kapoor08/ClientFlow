import "../helpers/match-media";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  Children,
  isValidElement,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { parseAsInteger, parseAsString, useQueryStates } from "nuqs";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  listeners: new Set<() => void>(),
  activeAdapters: 0,
  mounts: 0,
  clients: new Map<string, QueryClient>(),
  transitions: [] as Array<{ restore(): void }>,
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nonce": "root-test-nonce" }),
}));
vi.mock("geist/font/sans", () => ({ GeistSans: { variable: "font-sans-fixture" } }));
vi.mock("geist/font/mono", () => ({ GeistMono: { variable: "font-mono-fixture" } }));
vi.mock("next/font/local", () => ({
  default: ({ variable }: { variable: string }) => ({ variable }),
}));
vi.mock("nextjs-toploader", () => ({ default: () => null }));
vi.mock("@/components/analytics/OptionalAnalytics", () => ({
  OptionalAnalytics: () => <span data-testid="analytics-client" />,
}));
vi.mock("@/components/consent/CookieConsentBanner", () => ({ CookieConsentBanner: () => null }));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("@/utils/auth-client", () => ({
  authClient: { useSession: () => ({ isPending: true, error: null, data: null }) },
}));
vi.mock("@/core/infrastructure/document-navigation", () => ({
  reloadDocument: vi.fn(),
  navigateDocument: vi.fn(),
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
// Count mount lifetimes but delegate context, parsing, URL writes and navigation
// observation to the installed real Next/App NuqsAdapter (not TestingAdapter).
vi.mock("nuqs/adapters/next/app", async (importOriginal) => {
  const actual = await importOriginal<typeof import("nuqs/adapters/next/app")>();
  return {
    NuqsAdapter: (props: Parameters<typeof actual.NuqsAdapter>[0]) => {
      useEffect(() => {
        mocks.mounts++;
        mocks.activeAdapters++;
        return () => {
          mocks.activeAdapters--;
        };
      }, []);
      return <actual.NuqsAdapter {...props} />;
    },
  };
});
import RootLayout from "@/app/layout";
import { LocalDataTable, type LocalFilterConfig } from "@/components/data-table/LocalDataTable";
import { AuthenticatedQueryProvider } from "@/providers/QueryProvider";
import { beginQueryTransition } from "@/core/infrastructure/query-transition";

const router: AppRouterInstance = {
  replace: mocks.replace,
  push: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  refresh: vi.fn(),
  prefetch: vi.fn(),
  bfcacheId: "root-fixture",
};
function RouterBoundary({ children }: { children: ReactNode }) {
  const search = useSyncExternalStore(
    (listener) => {
      mocks.listeners.add(listener);
      window.addEventListener("popstate", listener);
      return () => {
        mocks.listeners.delete(listener);
        window.removeEventListener("popstate", listener);
      };
    },
    () => window.location.search,
    () => "",
  );
  const params = useMemo(() => new URLSearchParams(search), [search]);
  return (
    <AppRouterContext.Provider value={router}>
      <SearchParamsContext.Provider value={params}>{children}</SearchParamsContext.Provider>
    </AppRouterContext.Provider>
  );
}

async function root(children: ReactNode) {
  const layout = await RootLayout({ children });
  const body = Children.toArray(layout.props.children).find(
    (child) => isValidElement(child) && child.type === "body",
  ) as ReactElement<{ children: ReactNode }>;
  expect(body).toBeDefined();
  // Mount the exact root body composition without placing a second html/body
  // inside RTL's document. Fonts, analytics, consent and loader are fixtures.
  return render(<RouterBoundary>{body.props.children}</RouterBoundary>);
}
function QueryProbe({ name }: { name: string }) {
  mocks.clients.set(name, useQueryClient());
  const result = useQuery({ queryKey: ["same-key"], queryFn: async () => `${name} cached result` });
  return <p>{result.data ?? `${name} loading`}</p>;
}
function Filters() {
  mocks.clients.set("root", useQueryClient());
  const [value, setValue] = useQueryStates(
    {
      q: parseAsString.withDefault(""),
      status: parseAsString.withDefault(""),
      page: parseAsInteger.withDefault(1),
    },
    { shallow: false, clearOnDefault: true },
  );
  return (
    <>
      <output data-testid="filters">{JSON.stringify(value)}</output>
      <button onClick={() => void setValue({ status: "archived", page: 1 })}>Archive filter</button>
      <button onClick={() => void setValue({ q: null, status: null, page: null })}>
        Clear filters
      </button>
    </>
  );
}
const expected = {
  queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: false },
  mutations: { retry: 0 },
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.clients.clear();
  mocks.mounts = 0;
  mocks.activeAdapters = 0;
  window.history.replaceState(
    null,
    "",
    "/clients?q=alpha&status=active&page=3&untouched=keep#results",
  );
  mocks.replace.mockImplementation((url: string) => {
    window.history.replaceState(null, "", url);
    mocks.listeners.forEach((listener) => listener());
  });
});
afterEach(async () => {
  cleanup();
  act(() => {
    for (const handle of mocks.transitions.splice(0).reverse()) handle.restore();
  });
  await Promise.resolve();
  mocks.listeners.clear();
});

describe("CF-067 actual root provider composition", () => {
  it.each(["", "   ", "phc_synthetic_fixture"])(
    "mounts the analytics client only with a configured key (%j)",
    async (key) => {
      vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", key);
      try {
        await root(<p>Public content</p>);
        expect(Boolean(screen.queryByTestId("analytics-client"))).toBe(Boolean(key.trim()));
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );
  it("CF-069 preserves a search write overlapping filter retirement through the installed Next adapter", async () => {
    window.history.replaceState(
      null,
      "",
      "/clients?q=alpha&status=active&page=1&untouched=keep#results",
    );
    type Row = { id: string; name: string; status: string };
    const rows: Row[] = [
      { id: "a", name: "Alpha", status: "active" },
      { id: "b", name: "Beta", status: "inactive" },
    ];
    function TableConfig() {
      const [filters, setFilters] = useState<LocalFilterConfig<Row>[]>([
        {
          key: "status",
          label: "Status",
          options: [{ value: "active", label: "Active" }],
          match: (row, value) => row.status === value,
        },
      ]);
      return (
        <>
          <button onClick={() => setFilters([])}>Remove configured filters</button>
          <LocalDataTable
            data={rows}
            columns={[{ key: "name", header: "Name", cell: (row) => row.name }]}
            getRowKey={(row) => row.id}
            filters={filters}
            searchPlaceholder="Search local rows"
            searchAccessor={(row) => row.name}
          />
        </>
      );
    }
    await root(<TableConfig />);
    expect(screen.getByRole("cell", { name: "Alpha" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove configured filters" }));
    fireEvent.change(screen.getByPlaceholderText("Search local rows"), {
      target: { value: "Beta" },
    });
    await screen.findByRole("cell", { name: "Beta" });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("q")).toBe("Beta");
      expect(params.has("status")).toBe(false);
      expect(params.has("page")).toBe(false);
      expect(params.get("untouched")).toBe("keep");
    });
    expect(window.location.hash).toBe("#results");
    expect(mocks.activeAdapters).toBe(1);
  });
  it("keeps provider query-client construction in one reviewed configuration", () => {
    const sites: string[] = [];
    for (const file of readdirSync("providers").filter((file) => /\.tsx?$/.test(file))) {
      const path = `providers/${file}`,
        source = ts.createSourceFile(
          path,
          readFileSync(path, "utf8"),
          ts.ScriptTarget.Latest,
          true,
        );
      const visit = (node: ts.Node) => {
        if (
          ts.isNewExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "QueryClient"
        )
          sites.push(path);
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(sites).toEqual(["providers/RootQueryProvider.tsx"]);
  });
  it("mounts one real URL adapter with shared query defaults and intentionally distinct private caches", async () => {
    await root(
      <>
        <QueryProbe name="root" />
        <AuthenticatedQueryProvider
          identity={{ userId: "user", sessionId: "session", organizationId: "org" }}
        >
          <QueryProbe name="private" />
        </AuthenticatedQueryProvider>
      </>,
    );
    await screen.findByText("root cached result");
    await screen.findByText("private cached result");
    expect(mocks.activeAdapters).toBe(1);
    expect(mocks.mounts).toBe(1);
    const outer = mocks.clients.get("root")!,
      inner = mocks.clients.get("private")!;
    expect(outer).not.toBe(inner);
    expect(outer.getDefaultOptions()).toEqual(expected);
    expect(inner.getDefaultOptions()).toEqual(expected);
    expect(outer.getQueryData(["same-key"])).toBe("root cached result");
    expect(inner.getQueryData(["same-key"])).toBe("private cached result");
  });

  it("reads initial URL filters through the actual root and installed Next adapter", async () => {
    await root(<Filters />);
    expect(screen.getByTestId("filters")).toHaveTextContent(
      JSON.stringify({ q: "alpha", status: "active", page: 3 }),
    );
    expect(mocks.activeAdapters).toBe(1);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("writes filters, clears default pagination and preserves unrelated params/hash without replacing the cache", async () => {
    await root(<Filters />);
    const client = mocks.clients.get("root");
    fireEvent.click(screen.getByText("Archive filter"));
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get("status")).toBe("archived"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("filters")).toHaveTextContent('"status":"archived"'),
    );
    const search = new URLSearchParams(window.location.search);
    expect(search.get("page")).toBeNull();
    expect(search.get("q")).toBe("alpha");
    expect(search.get("untouched")).toBe("keep");
    expect(window.location.hash).toBe("#results");
    expect(mocks.replace).toHaveBeenCalled();
    expect(mocks.clients.get("root")).toBe(client);
    expect(mocks.mounts).toBe(1);
  });

  it("clears default filters without losing unrelated URL state", async () => {
    await root(<Filters />);
    fireEvent.click(screen.getByText("Clear filters"));
    await waitFor(() => expect(window.location.search).toBe("?untouched=keep"));
    expect(window.location.hash).toBe("#results");
    await waitFor(() =>
      expect(screen.getByTestId("filters")).toHaveTextContent(
        JSON.stringify({ q: "", status: "", page: 1 }),
      ),
    );
  });

  it("observes browser navigation updates through the same single adapter", async () => {
    await root(<Filters />);
    act(() => {
      window.history.replaceState(null, "", "/clients?q=restored&status=inactive&page=2");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() =>
      expect(screen.getByTestId("filters")).toHaveTextContent(
        JSON.stringify({ q: "restored", status: "inactive", page: 2 }),
      ),
    );
    expect(mocks.activeAdapters).toBe(1);
    expect(mocks.mounts).toBe(1);
  });

  it("retains the adapter while intentional query-scope retirement mounts a fresh client", async () => {
    await root(<Filters />);
    const previous = mocks.clients.get("root")!;
    previous.setQueryData(["retired"], "old data");
    let transition!: ReturnType<typeof beginQueryTransition>;
    act(() => {
      transition = beginQueryTransition();
    });
    expect(screen.getByRole("status")).toHaveTextContent("Refreshing your workspace");
    expect(previous.getQueryCache().getAll()).toHaveLength(0);
    expect(mocks.activeAdapters).toBe(1);
    act(() => transition.restore());
    await screen.findByTestId("filters");
    expect(mocks.clients.get("root")).not.toBe(previous);
    expect(mocks.clients.get("root")!.getDefaultOptions()).toEqual(expected);
    expect(screen.getByTestId("filters")).toHaveTextContent('"q":"alpha"');
    expect(mocks.mounts).toBe(1);
  });
});
