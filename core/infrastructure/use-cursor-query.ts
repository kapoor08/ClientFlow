"use client";
import { useState } from "react";
import { useQuery, type QueryKey } from "@tanstack/react-query";
import type { HistoryPageInfo } from "@/schemas/history-pagination";

/** One visible window, not an ever-growing/refetching cache of history pages. */
export function useCursorQuery<T extends { pageInfo?: HistoryPageInfo }>({
  queryKey,
  queryFn,
  enabled = true,
  refreshMs = false,
}: {
  queryKey: QueryKey;
  queryFn: (cursor: string | null, signal: AbortSignal) => Promise<T>;
  enabled?: boolean;
  refreshMs?: number | false;
}) {
  const scope = JSON.stringify(queryKey);
  const [navigation, setNavigation] = useState<{ scope: string; cursors: (string | null)[] }>({
    scope,
    cursors: [null],
  });
  const cursors = navigation.scope === scope ? navigation.cursors : [null];
  const cursor = cursors.at(-1) ?? null;
  const result = useQuery({
    queryKey: [...queryKey, "history", cursor],
    queryFn: ({ signal }) => queryFn(cursor, signal),
    enabled,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: cursor ? false : refreshMs,
  });
  return {
    ...result,
    isOlder: cursor !== null,
    older: () => {
      const next = result.data?.pageInfo?.nextCursor;
      if (next) setNavigation({ scope, cursors: [...cursors, next] });
    },
    newer: () =>
      setNavigation({
        scope,
        cursors: cursors.slice(0, -1).length ? cursors.slice(0, -1) : [null],
      }),
    latest: () => setNavigation({ scope, cursors: [null] }),
  };
}
