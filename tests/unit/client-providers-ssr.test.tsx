// @vitest-environment node
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useQueryClient } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";

vi.mock("nuqs/adapters/next/app", () => ({
  NuqsAdapter: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("@/utils/auth-client", () => ({ authClient: {} }));
import ClientProviders from "@/providers/ClientProviders";

it("server-renders the real theme bootstrap with the CSP nonce and query context", () => {
  function Child() {
    const query = useQueryClient();
    const staleTime = query.getDefaultOptions().queries?.staleTime;
    if (typeof staleTime !== "number") throw new Error("Expected the numeric root cache policy");
    return <span>{staleTime}</span>;
  }
  const html = renderToStaticMarkup(
    <ClientProviders nonce="merge-test-nonce">
      <Child />
    </ClientProviders>,
  );
  expect(html).toContain('nonce="merge-test-nonce"');
  expect(html).toContain("<span>60000</span>");
});
