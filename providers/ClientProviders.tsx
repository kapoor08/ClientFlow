"use client";

import { useEffect, useSyncExternalStore } from "react";
import { purgeLegacySearchHistory } from "@/core/search/history";
import type { ReactNode } from "react";
import { QueryProvider } from "./QueryProvider";
import { reloadDocument } from "@/core/infrastructure/document-navigation";
import {
  subscribeQueryTransition,
  queryTransitionSnapshot,
  queryTransitionServerSnapshot,
} from "@/core/infrastructure/query-transition";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { Toaster } from "@/components/ui/sonner";

type ClientProvidersProps = {
  children: ReactNode;
};

export default function ClientProviders({ children }: ClientProvidersProps) {
  useEffect(() => {
    purgeLegacySearchHistory();
  }, []);
  const transition = useSyncExternalStore(
    subscribeQueryTransition,
    queryTransitionSnapshot,
    queryTransitionServerSnapshot,
  );

  return (
    <NuqsAdapter>
      {transition.blocked ? (
        <div>
          <p role="status">Refreshing your workspace…</p>
          <button type="button" onClick={reloadDocument}>
            Reload page
          </button>
        </div>
      ) : (
        <QueryProvider key={transition.version}>
          {children}
          <Toaster position="bottom-right" richColors />
        </QueryProvider>
      )}
    </NuqsAdapter>
  );
}
