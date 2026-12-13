"use client";
import { Button } from "@/components/ui/button";
import type { HistoryPageInfo } from "@/schemas/history-pagination";

export function HistoryPager({
  pageInfo,
  isOlder,
  isFetching,
  onOlder,
  onNewer,
  onLatest,
  error,
  onRetry,
  noun = "entries",
}: {
  pageInfo?: HistoryPageInfo;
  isOlder: boolean;
  isFetching?: boolean;
  onOlder: () => void;
  onNewer: () => void;
  onLatest: () => void;
  error?: boolean;
  onRetry?: () => void;
  noun?: string;
}) {
  if (isFetching && !pageInfo)
    return (
      <div role="status" className="px-4 py-3 text-sm">
        Loading {noun}…
      </div>
    );
  if (!pageInfo?.hasMore && !isOlder && !error) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-2 px-4 py-3"
      aria-label={`${noun} history navigation`}
    >
      {error && (
        <span role="alert" className="text-destructive text-sm">
          Could not load {noun}.{" "}
          <button className="underline" onClick={onRetry}>
            Try again
          </button>
        </span>
      )}
      {isOlder && (
        <>
          <Button size="sm" variant="outline" disabled={isFetching} onClick={onNewer}>
            Newer {noun}
          </Button>
          <Button size="sm" variant="ghost" disabled={isFetching} onClick={onLatest}>
            Latest {noun}
          </Button>
        </>
      )}
      {pageInfo?.hasMore && (
        <Button size="sm" variant="outline" disabled={isFetching || error} onClick={onOlder}>
          Older {noun}
        </Button>
      )}
    </div>
  );
}
