"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import {
  registerQueryClient,
  beginQueryTransition,
  queryTransitionSnapshot,
} from "@/core/infrastructure/query-transition";
import { reloadDocument } from "@/core/infrastructure/document-navigation";
import { authClient } from "@/utils/auth-client";
import { getDocumentWorkspaceId } from "@/core/infrastructure/workspace-fetch";

/**
 * Single query-client configuration for root and authenticated scopes.
 * Separate instances are intentional: private scopes must not reuse the root
 * client's cache. Keep policy changes here so all scopes share the defaults.
 */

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

export type QueryIdentity = { userId: string; sessionId: string; organizationId?: string };
export function queryIdentityKey(identity: QueryIdentity) {
  return JSON.stringify([identity.userId, identity.sessionId, identity.organizationId ?? null]);
}
function SessionGuard({
  identity,
  children,
  allowSessionRotation = false,
}: {
  identity: QueryIdentity;
  children: ReactNode;
  allowSessionRotation?: boolean;
}) {
  const session = authClient.useSession();
  const documentWorkspace = identity.organizationId ? getDocumentWorkspaceId() : undefined;
  const changedWorkspace =
    documentWorkspace !== undefined && documentWorkspace !== identity.organizationId;
  const changed =
    changedWorkspace ||
    (!session.isPending &&
      (session.error?.status === 401 ||
        session.error?.status === 403 ||
        (!session.error &&
          (!session.data ||
            session.data.user.id !== identity.userId ||
            (!allowSessionRotation && session.data.session.id !== identity.sessionId)))));
  useEffect(() => {
    if (!changed) return;
    if (!queryTransitionSnapshot().blocked) beginQueryTransition();
    reloadDocument();
  }, [changed]);
  return changed ? <p role="status">Refreshing session…</p> : children;
}
/** Distinct clients namespace inline keys, optimistic writes and invalidations. */
export function AuthenticatedQueryProvider({
  identity,
  children,
  allowSessionRotation = false,
}: {
  identity: QueryIdentity;
  children: ReactNode;
  allowSessionRotation?: boolean;
}) {
  return (
    <QueryProvider key={queryIdentityKey(identity)}>
      <SessionGuard identity={identity} allowSessionRotation={allowSessionRotation}>
        {children}
      </SessionGuard>
    </QueryProvider>
  );
}
