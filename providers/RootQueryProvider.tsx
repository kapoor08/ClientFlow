"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { registerQueryClient } from "@/core/infrastructure/query-transition";
export function QueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Preserve the root provider's one-minute freshness policy.
            staleTime: 60 * 1000,
            // Retry failed requests 1 time
            retry: 1,
            refetchOnWindowFocus: false,
          },
          mutations: {
            // Retry failed mutations 0 times (don't retry by default)
            retry: 0,
          },
        },
      }),
  );

  useEffect(() => registerQueryClient(queryClient), [queryClient]);
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
