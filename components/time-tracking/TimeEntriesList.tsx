"use client";
import { useCursorQuery } from "@/core/infrastructure/use-cursor-query";
import { HistoryPager } from "@/components/shared/HistoryPager";
import type { HistoryPageInfo } from "@/schemas/history-pagination";

import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2, Loader2, Clock, ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import { minutesToEstimate } from "@/components/form";
import { useTimeEntryAccess } from "@/core/time-entries/useAccess";

export type TimeEntryRow = {
  id: string;
  projectId: string;
  taskId: string | null;
  taskTitle: string | null;
  userId: string;
  userName: string;
  minutes: number;
  description: string | null;
  loggedAt: string;
  createdAt: string;
};

type Props = {
  /** When set, lists entries scoped to this task. */
  taskId?: string;
  /** When set (and no taskId), lists entries scoped to this project. */
  projectId?: string;
  /** Current user - used to gate the delete button to entry owners. */
  currentUserId: string;
  /** Collapsed by default - click the header to expand. */
  defaultExpanded?: boolean;
};

export const timeEntriesKeys = {
  byTask: (taskId: string) => ["time-entries", "task", taskId] as const,
  byProject: (projectId: string) => ["time-entries", "project", projectId] as const,
};

function getKey(taskId?: string, projectId?: string) {
  if (taskId) return timeEntriesKeys.byTask(taskId);
  if (projectId) return timeEntriesKeys.byProject(projectId);
  return ["time-entries", "none"] as const;
}

export function TimeEntriesList({
  taskId,
  projectId,
  currentUserId,
  defaultExpanded = false,
}: Props) {
  const access = useTimeEntryAccess();
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState(defaultExpanded);

  const queryKey = getKey(taskId, projectId);

  const history = useCursorQuery({
    queryKey,
    queryFn: async (
      cursor,
      signal,
    ): Promise<{ entries: TimeEntryRow[]; totalMinutes?: number; pageInfo?: HistoryPageInfo }> => {
      const qs = new URLSearchParams();
      if (cursor) qs.set("cursor", cursor);
      if (taskId) qs.set("taskId", taskId);
      else if (projectId) qs.set("projectId", projectId);
      const res = await workspaceFetch(`/api/time-entries?${qs.toString()}`, { signal });
      if (!res.ok) throw new Error("Failed to load time entries");
      return res.json();
    },
    enabled: access.visible && (!taskId || access.canReadTasks) && !!(taskId || projectId),
  });

  const { data, isLoading } = history;
  const entries = history.isError ? [] : (data?.entries ?? []);
  const totalMinutes = data?.totalMinutes ?? entries.reduce((sum, e) => sum + e.minutes, 0);

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await workspaceFetch(`/api/time-entries/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as { error?: string }).error ?? "Failed to delete entry");
      }
    },
    onSuccess: () => {
      toast.success("Time entry deleted.");
      qc.invalidateQueries({ queryKey });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to delete entry.");
    },
  });

  if (
    !access.visible ||
    (taskId && !access.canReadTasks) ||
    (entries.length === 0 && !isLoading && !history.isOlder && !history.isError)
  ) {
    return null;
  }

  return (
    <div className="border-border rounded-md border">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="hover:bg-secondary/40 flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left transition-colors"
      >
        <div className="flex items-center gap-2 text-sm">
          {expanded ? (
            <ChevronDown size={13} className="text-muted-foreground" />
          ) : (
            <ChevronRight size={13} className="text-muted-foreground" />
          )}
          <Clock size={13} className="text-muted-foreground" />
          <span className="text-foreground font-medium">{minutesToEstimate(totalMinutes)}</span>
          <span className="text-muted-foreground">
            · {entries.length} {entries.length === 1 ? "entry" : "entries"}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="divide-border border-border divide-y border-t">
          {isLoading ? (
            <div className="flex items-center justify-center py-4">
              <Loader2 size={14} className="text-muted-foreground animate-spin" />
            </div>
          ) : (
            entries.map((entry) => {
              const canDelete =
                access.canDelete && (entry.userId === currentUserId || access.canDeleteOthers);
              return (
                <div
                  key={entry.id}
                  className="group flex items-start justify-between gap-3 px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                      <span className="text-foreground font-medium">
                        {minutesToEstimate(entry.minutes)}
                      </span>
                      <span className="text-muted-foreground text-xs">by {entry.userName}</span>
                      <span className="text-muted-foreground/70 text-[10px]">
                        · {formatDistanceToNow(new Date(entry.loggedAt), { addSuffix: true })}
                      </span>
                    </div>
                    {entry.description && (
                      <p className="text-muted-foreground mt-0.5 text-xs leading-snug">
                        {entry.description}
                      </p>
                    )}
                  </div>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => deleteMutation.mutate(entry.id)}
                      disabled={deleteMutation.isPending}
                      className="text-muted-foreground hover:text-danger shrink-0 cursor-pointer rounded p-1 opacity-0 transition-opacity group-hover:opacity-100 disabled:opacity-40"
                      title="Delete entry"
                    >
                      {deleteMutation.isPending && deleteMutation.variables === entry.id ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Trash2 size={12} />
                      )}
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
      {expanded && (
        <HistoryPager
          pageInfo={data?.pageInfo}
          isOlder={history.isOlder}
          isFetching={history.isFetching}
          onOlder={history.older}
          onNewer={history.newer}
          onLatest={history.latest}
          error={history.isError}
          onRetry={() => void history.refetch()}
        />
      )}
    </div>
  );
}
