"use client";
import { useCursorQuery } from "@/core/infrastructure/use-cursor-query";
import { HistoryPager } from "@/components/shared/HistoryPager";
import type { HistoryPageInfo } from "@/schemas/history-pagination";

import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Clock, Plus, Trash2 } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LogTimeDialog } from "@/components/time-tracking/LogTimeDialog";
import type { TimeEntryItem } from "@/server/time-entries";
import { formatDate, formatMinutes } from "@/utils/date";
import { useTimeEntryAccess } from "@/core/time-entries/useAccess";

type TimesheetData = {
  pageInfo?: HistoryPageInfo;
  entries: TimeEntryItem[];
  summary: { totalMinutes: number; entryCount: number };
};

type RowProps = {
  entry: TimeEntryItem;
  onDeleted: () => void;
  canDelete: boolean;
};

function TimeEntryRow({ entry, onDeleted, canDelete }: RowProps) {
  const [busy, setBusy] = useState(false);

  async function handleDelete() {
    if (!canDelete) return;
    setBusy(true);
    try {
      const res = await workspaceFetch(`/api/time-entries/${entry.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.error ?? "Delete failed.");
      }
      toast.success("Time entry deleted.");
      onDeleted();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr className="border-border hover:bg-secondary/30 border-b transition-colors last:border-0">
      <td className="text-muted-foreground px-4 py-3 text-xs">{formatDate(entry.loggedAt)}</td>
      <td className="text-foreground px-4 py-3 text-sm font-medium">{entry.userName}</td>
      <td className="text-muted-foreground hidden px-4 py-3 text-xs md:table-cell">
        {entry.taskTitle ?? <span className="text-muted-foreground/60 italic">No task</span>}
      </td>
      <td className="text-foreground px-4 py-3 font-mono text-sm font-medium">
        {formatMinutes(entry.minutes)}
      </td>
      <td className="text-muted-foreground hidden px-4 py-3 text-xs md:table-cell">
        {entry.description ?? "-"}
      </td>
      <td className="px-4 py-3 text-right">
        <TooltipProvider delayDuration={300}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                onClick={handleDelete}
                disabled={!canDelete || busy}
                className="text-muted-foreground hover:text-destructive cursor-pointer transition-colors disabled:pointer-events-none disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Delete entry</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </td>
    </tr>
  );
}

type Props = {
  projectId: string;
  currentUserId: string;
};

export function ProjectTimesheetSection({ projectId, currentUserId }: Props) {
  const access = useTimeEntryAccess();
  const qc = useQueryClient();
  const [logOpen, setLogOpen] = useState(false);

  const history = useCursorQuery<TimesheetData>({
    queryKey: ["project-timesheet", projectId],
    queryFn: (cursor, signal) =>
      workspaceFetch(
        `/api/projects/${projectId}/time-entries${cursor ? "?cursor=" + encodeURIComponent(cursor) : ""}`,
        { signal },
      ).then((r) => {
        if (!r.ok) throw new Error("Time entries unavailable.");
        return r.json();
      }),
    enabled: access.visible,
  });

  const { isLoading } = history;
  const data = history.isError ? undefined : history.data;
  function refresh() {
    history.latest();
    qc.invalidateQueries({ queryKey: ["project-timesheet", projectId] });
  }

  const totalMinutes = data?.summary?.totalMinutes ?? 0;
  if (!access.visible) return null;

  return (
    <div className="rounded-card border-border bg-card shadow-cf-1 border">
      <div className="border-border flex items-center justify-between border-b px-6 py-4">
        <div className="flex items-center gap-2">
          <Clock size={15} className="text-muted-foreground" />
          <span className="text-foreground text-sm font-semibold">Time Tracking</span>
          {totalMinutes > 0 && (
            <span className="rounded-pill bg-primary/10 text-primary px-2 py-0.5 text-xs font-medium">
              {formatMinutes(totalMinutes)} total
            </span>
          )}
        </div>
        <Button
          disabled={!access.canCreate}
          size="sm"
          variant="outline"
          className="cursor-pointer"
          onClick={() => setLogOpen(true)}
        >
          <Plus className="h-3.5 w-3.5" />
          Log Time
        </Button>
      </div>

      <div className="overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-border bg-secondary/50 border-b">
              <th className="text-muted-foreground px-4 py-2.5 text-left text-xs font-semibold">
                Date
              </th>
              <th className="text-muted-foreground px-4 py-2.5 text-left text-xs font-semibold">
                Member
              </th>
              <th className="text-muted-foreground hidden px-4 py-2.5 text-left text-xs font-semibold md:table-cell">
                Task
              </th>
              <th className="text-muted-foreground px-4 py-2.5 text-left text-xs font-semibold">
                Time
              </th>
              <th className="text-muted-foreground hidden px-4 py-2.5 text-left text-xs font-semibold md:table-cell">
                Description
              </th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              Array.from({ length: 3 }).map((_, i) => (
                <tr key={i} className="border-border border-b last:border-0">
                  <td className="px-4 py-3">
                    <Skeleton className="h-3 w-20" />
                  </td>
                  <td className="px-4 py-3">
                    <Skeleton className="h-3 w-24" />
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    <Skeleton className="h-3 w-28" />
                  </td>
                  <td className="px-4 py-3">
                    <Skeleton className="h-3 w-12" />
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    <Skeleton className="h-3 w-32" />
                  </td>
                  <td className="px-4 py-3" />
                </tr>
              ))
            ) : !data?.entries.length ? (
              <tr>
                <td colSpan={6} className="text-muted-foreground px-4 py-10 text-center text-sm">
                  No time logged yet.{" "}
                  <button
                    disabled={!access.canCreate}
                    className="text-primary cursor-pointer hover:underline"
                    onClick={() => setLogOpen(true)}
                  >
                    Log the first entry
                  </button>
                </td>
              </tr>
            ) : (
              data.entries.map((entry) => (
                <TimeEntryRow
                  key={entry.id}
                  entry={entry}
                  canDelete={
                    access.canDelete && (entry.userId === currentUserId || access.canDeleteOthers)
                  }
                  onDeleted={refresh}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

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
      <LogTimeDialog
        open={logOpen}
        onClose={() => setLogOpen(false)}
        onLogged={refresh}
        projectId={projectId}
      />
    </div>
  );
}
