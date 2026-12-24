"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { purgeLegacySearchHistory } from "@/core/search/history";
import type { ReactNode } from "react";
import { QueryProvider } from "./RootQueryProvider";
import { reloadDocument } from "@/core/infrastructure/document-navigation";
import {
  subscribeQueryTransition,
  queryTransitionSnapshot,
  queryTransitionServerSnapshot,
} from "@/core/infrastructure/query-transition";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { Toaster } from "@/components/ui/sonner";
import { LazyMotion } from "framer-motion";
import { ThemeProvider } from "next-themes";

const loadMotionFeatures = () => import("@/lib/motion-features").then((mod) => mod.default);

type ClientProvidersProps = {
  children: ReactNode;
  nonce?: string;
};

export default function ClientProviders({ children, nonce }: ClientProvidersProps) {
  const homepage = usePathname() === "/";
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
          <ThemeProvider attribute="class" forcedTheme="light" enableSystem={false} nonce={nonce}>
            {/* The homepage uses desktop-only GSAP, not Framer Motion. Mount
                LazyMotion on other routes so navigation still loads its features. */}
            {homepage ? (
              children
            ) : (
              <LazyMotion features={loadMotionFeatures}>{children}</LazyMotion>
            )}
            <Toaster position="bottom-right" richColors />
          </ThemeProvider>
        </QueryProvider>
      )}
    </NuqsAdapter>
  );
}
