import "../helpers/match-media";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { m } from "framer-motion";
import ClientProviders from "@/providers/ClientProviders";

const state = vi.hoisted(() => ({ featureLoads: 0 }));
vi.mock("nuqs/adapters/next/app", () => ({
  NuqsAdapter: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/motion-features", async () => {
  state.featureLoads++;
  const { domAnimation } = await import("framer-motion");
  return { default: domAnimation };
});
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => <span>Toast host</span> }));
vi.mock("@/utils/auth-client", () => ({ authClient: {} }));

afterEach(cleanup);

it("skips homepage motion features and loads real animation after navigation while keeping the root query client", async () => {
  const clients: QueryClient[] = [];
  function Probe({ animated }: { animated: boolean }) {
    clients.push(useQueryClient());
    return animated ? (
      <m.div
        data-testid="animation"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0 }}
      >
        Other public page
      </m.div>
    ) : (
      <p>Homepage content</p>
    );
  }
  const tree = (pathname: string) => (
    <PathnameContext.Provider value={pathname}>
      <ClientProviders nonce="homepage-test-nonce">
        <Probe animated={pathname !== "/"} />
      </ClientProviders>
    </PathnameContext.Provider>
  );
  const view = render(tree("/"));
  expect(screen.getByText("Homepage content")).toBeVisible();
  expect(screen.getByText("Toast host")).toBeInTheDocument();
  expect(state.featureLoads).toBe(0);
  const original = clients[0];
  view.rerender(tree("/features"));
  await waitFor(() => expect(state.featureLoads).toBe(1));
  await waitFor(() => expect(screen.getByTestId("animation")).toHaveStyle({ opacity: 1 }));
  expect(clients.every((client) => client === original)).toBe(true);
  view.rerender(tree("/"));
  expect(screen.getByText("Homepage content")).toBeVisible();
  expect(state.featureLoads).toBe(1);
  expect(clients.every((client) => client === original)).toBe(true);
});
