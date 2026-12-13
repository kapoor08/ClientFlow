"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

export const LEGACY_SEARCH_HISTORY_KEY = "cf_search_history";
export const MAX_SEARCH_HISTORY = 6;
export type SearchHistoryItem = {
  label: string;
  href: string;
  type: "client" | "project" | "task" | "nav";
};
export const searchHistoryKey = (userId: string, organizationId?: string) =>
  ["search-history", userId, organizationId ?? null] as const;

export function purgeLegacySearchHistory() {
  // The shared value has no trustworthy owner; never parse or reassign it.
  try {
    localStorage.removeItem(LEGACY_SEARCH_HISTORY_KEY);
  } catch {
    /* Storage can be disabled. */
  }
}

function minimalItem(item: SearchHistoryItem): SearchHistoryItem | null {
  if (
    typeof item.label !== "string" ||
    !item.label.trim() ||
    typeof item.href !== "string" ||
    item.href.length > 1024 ||
    !item.href.startsWith("/") ||
    item.href.startsWith("//") ||
    /[\\\s]/.test(item.href) ||
    [...item.href].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    !["client", "project", "task", "nav"].includes(item.type)
  )
    return null;
  // Copy only the fields needed to reopen an item. No company/project subtitles,
  // search text, response payloads, timestamps or browser-storage persistence.
  return { label: item.label.trim().slice(0, 160), href: item.href, type: item.type };
}

export function useSearchHistory(userId: string, organizationId?: string) {
  const client = useQueryClient();
  const key = searchHistoryKey(userId, organizationId);
  const available = !!userId && !!organizationId;
  const { data = [] } = useQuery<SearchHistoryItem[]>({
    queryKey: key,
    initialData: [],
    enabled: false,
    queryFn: () => client.getQueryData<SearchHistoryItem[]>(key) ?? [],
  });
  useEffect(() => {
    purgeLegacySearchHistory();
  }, []);
  return {
    history: available ? data : [],
    push(item: SearchHistoryItem) {
      const minimal = minimalItem(item);
      if (!available || !minimal) return;
      client.setQueryData<SearchHistoryItem[]>(key, (previous) =>
        [minimal, ...(previous ?? []).filter((entry) => entry.href !== minimal.href)].slice(
          0,
          MAX_SEARCH_HISTORY,
        ),
      );
    },
    remove(href: string) {
      if (!available) return;
      client.setQueryData<SearchHistoryItem[]>(key, (previous) =>
        (previous ?? []).filter((entry) => entry.href !== href),
      );
    },
  };
}
