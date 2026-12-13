"use client";

import { useTimeEntryAccess } from "@/core/time-entries/useAccess";

import { useState } from "react";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { cn } from "@/utils/cn";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { TiptapEditor } from "@/components/ui/tiptap-editor";
import {
  useTaskDetail,
  useSubtasks,
  useToggleSubtask,
  useDeleteSubtask,
  taskDetailKeys,
} from "@/core/task-detail/useCase";
import { useUpdateTask, useDeleteTask } from "@/core/tasks/useCase";

import { DeleteTaskDialog } from "./DeleteTaskDialog";
import { http } from "@/core/infrastructure";

import { CreateTaskDialog } from "./CreateTaskDialog";
import { LogTimeDialog } from "@/components/time-tracking/LogTimeDialog";
import { TimeEntriesList, timeEntriesKeys } from "@/components/time-tracking/TimeEntriesList";
import {
  X,
  User,
  Clock,
  Folder,
  CheckSquare,
  Square,
  Plus,
  Trash2,
  MoreHorizontal,
} from "lucide-react";

import type { MemberOption } from "./detail/types";
import { RelativeTime, InlineTitle, TAG_COLORS } from "./detail/TaskDetailFields";
import { FilePreviewModal, type PreviewFile } from "./detail/TaskFilePreview";
import { TaskDetailHistory } from "./detail/TaskDetailHistory";

import { useTaskDraft } from "./detail/useTaskDraft";

import { TaskProperties } from "./detail/TaskProperties";

type TaskDetailSheetProps = {
  taskId: string | null;
  onClose: () => void;
  currentUserId?: string;
};

export function TaskDetailSheet({ taskId, onClose, currentUserId }: TaskDetailSheetProps) {
  return (
    <TaskDetailSession
      key={taskId ?? "closed"}
      taskId={taskId}
      onClose={onClose}
      currentUserId={currentUserId}
    />
  );
}

function TaskDetailSession({ taskId, onClose, currentUserId }: TaskDetailSheetProps) {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useQueryState(
    "tab",
    parseAsStringLiteral(["comments", "logs", "files"] as const).withDefault("comments"),
  );
  // ── Local field state (batched by Save Changes) ────────────────────────────
  const [subtaskDialogOpen, setSubtaskDialogOpen] = useState(false);
  const [logTimeOpen, setLogTimeOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [previewFile, setPreviewFile] = useState<PreviewFile | null>(null);
  const { data: taskData, isLoading: taskLoading } = useTaskDetail(taskId);
  const { data: subtasksData } = useSubtasks(taskId);

  const updateTask = useUpdateTask();
  const deleteTaskMutation = useDeleteTask();
  const toggleSubtask = useToggleSubtask(taskId ?? "");
  const deleteSubtaskMutation = useDeleteSubtask(taskId ?? "");
  const { data: teamData } = useQuery({
    queryKey: ["team-task-detail"],
    queryFn: ({ signal }) =>
      http<{ members: MemberOption[] }>("/api/team", { signal }).then((r) => ({
        members: r.members ?? [],
      })),
    enabled: !!taskId,
    staleTime: 60 * 1000,
  });

  const allMembers = teamData?.members ?? [];
  const timeAccess = useTimeEntryAccess();
  const task = taskData;
  const draft = useTaskDraft(task);
  const {
    localStatus,
    localPriority,
    localAssignees,
    setAssigneeBaseline,
    localDueDate,
    localEstimate,
    localTags,
    localDescription,
    setLocalDescription,
    taskAssigneeIds,
    localAssigneeIds,
  } = draft;
  const access = task?.access ?? {
    visible: false,
    canCreate: false,
    canEdit: false,
    canDelete: false,
  };

  const subtasks = subtasksData?.subtasks ?? [];

  const subtasksDone = subtasks.filter((s) => s.status === "done").length;

  // ─── Save helpers ──────────────────────────────────────────────────────────

  function handleSaveChanges() {
    if (!task) return;
    updateTask.mutate(
      {
        taskId: task.id,
        data: {
          projectId: task.projectId,
          title: task.title,
          description: localDescription,
          status: localStatus,
          priority: localPriority,
          assigneeUserIds:
            JSON.stringify(localAssigneeIds) !== JSON.stringify(taskAssigneeIds)
              ? localAssignees.map((a) => a.userId)
              : undefined,
          dueDate: localDueDate,
          estimateMinutes: localEstimate,
          columnId: task.columnId ?? null,
          tags: localTags,
        },
      },
      {
        onSuccess: () => {
          setAssigneeBaseline(localAssignees.map((a) => a.userId));
          toast.success("Changes saved.");
        },
        onError: (err) => toast.error(err.message ?? "Failed to update task."),
      },
    );
  }

  function saveField(updates: Record<string, unknown>) {
    if (!task) return;
    updateTask.mutate(
      {
        taskId: task.id,
        data: {
          projectId: task.projectId,
          title: task.title,
          description: task.description ?? "",
          status: task.status,
          priority: task.priority ?? null,
          dueDate: task.dueDate ?? null,
          estimateMinutes: task.estimateMinutes ?? null,
          columnId: task.columnId ?? null,
          tags: task.tags ?? [],
          ...updates,
        },
      },
      {
        onError: (err) => toast.error(err.message ?? "Failed to update task."),
      },
    );
  }

  return (
    <Dialog
      open={!!taskId}
      onOpenChange={(v) => {
        if (!v) {
          setActiveTab(null);
          onClose();
        }
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="w-[90vw] max-w-350! gap-0 overflow-visible p-0"
        showCloseButton={false}
        onInteractOutside={(e) => {
          // e.target is the DialogContent node itself (Radix dispatches the custom event on it).
          // The actual outside element is in e.detail.originalEvent.target.
          const outsideTarget = (e as CustomEvent<{ originalEvent: Event }>).detail?.originalEvent
            ?.target as Element | null;
          if (outsideTarget?.closest?.("[data-mention-dropdown]")) {
            e.preventDefault();
          }
        }}
      >
        <DialogTitle className="sr-only">{task?.title ?? "Task detail"}</DialogTitle>

        {/* Full-height flex layout - own div so we're not fighting DialogContent's base `grid` class */}
        <div className="flex h-[90vh] flex-col overflow-hidden rounded-xl">
          {/* ── Modal header bar ── */}
          <div className="border-border flex shrink-0 items-center gap-3 border-b px-5 py-2.5">
            <div className="text-muted-foreground flex min-w-0 flex-1 items-center gap-1.5 text-xs">
              <Folder size={11} className="shrink-0" />
              <span className="truncate">{task?.projectName ?? "-"}</span>
              {task?.columnName && (
                <>
                  <span className="text-border">/</span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                    style={{ backgroundColor: task.columnColor ?? "#3b82f6" }}
                  >
                    {task.columnName}
                  </span>
                </>
              )}
              {task?.refNumber && (
                <>
                  <span className="text-border">·</span>
                  <span className="text-muted-foreground/70 font-mono text-[10px]">
                    {task.refNumber}
                  </span>
                </>
              )}
            </div>
            {task && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="text-muted-foreground hover:bg-secondary hover:text-foreground flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors"
                    aria-label="Task options"
                  >
                    <MoreHorizontal size={15} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-40">
                  <DropdownMenuItem
                    disabled={!access.canDelete}
                    onClick={() => setConfirmDelete(true)}
                    className="text-danger! focus:text-danger! hover:text-danger focus:bg-danger/10 cursor-pointer gap-2 text-xs"
                  >
                    <Trash2 size={13} />
                    Delete task
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <button
              onClick={onClose}
              className="text-muted-foreground hover:bg-secondary hover:text-foreground flex h-7 w-7 items-center justify-center rounded-md transition-colors"
              aria-label="Close"
            >
              <X size={15} />
            </button>
          </div>

          {taskLoading || !task ? (
            <div className="flex-1 space-y-4 overflow-y-auto p-6">
              <Skeleton className="h-7 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-32 w-full" />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* ─── Left pane ──────────────────────────────────────────────── */}
              <div className="scrollbar-thin border-border min-h-0 flex-1 overflow-y-auto border-r p-6">
                {/* Title */}
                <DialogHeader className="mb-5">
                  <InlineTitle
                    editable={access.canEdit}
                    value={task.title}
                    onSave={(v) => saveField({ title: v })}
                  />
                </DialogHeader>

                {/* Properties - 2-column grid */}
                <TaskProperties
                  task={task}
                  draft={draft}
                  allMembers={allMembers}
                  currentUserId={currentUserId}
                  isSaving={updateTask.isPending}
                  onSave={handleSaveChanges}
                  onLogTime={() => setLogTimeOpen(true)}
                  canLogTime={timeAccess.canCreate}
                />

                {/* Description */}
                <div className="mb-5">
                  <p className="text-foreground mb-2 text-sm font-medium">Description</p>
                  <div className="rounded-card border-border overflow-hidden border">
                    <TiptapEditor
                      editable={access.canEdit}
                      key={task.id}
                      content={localDescription}
                      placeholder="Add a description…"
                      members={allMembers.map((m) => ({
                        id: m.userId,
                        name: m.name,
                      }))}
                      onChange={(html) => {
                        const normalized = html === "<p></p>" ? "" : html;
                        setLocalDescription(normalized);
                      }}
                    />
                  </div>
                </div>

                {/* ─── Time Logged ──────────────────────────────────────────── */}
                {task?.id && (
                  <div className="mb-5">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-foreground flex items-center gap-1.5 text-sm font-medium">
                        <Clock size={13} />
                        Time Logged
                      </p>
                      <button
                        disabled={!timeAccess.canCreate}
                        type="button"
                        onClick={() => setLogTimeOpen(true)}
                        className="text-muted-foreground hover:text-foreground flex cursor-pointer items-center gap-1 text-xs transition-colors"
                      >
                        <Plus size={12} /> Log
                      </button>
                    </div>
                    <TimeEntriesList taskId={task.id} currentUserId={currentUserId ?? ""} />
                  </div>
                )}

                {/* ─── Subtasks ─────────────────────────────────────────────── */}
                <div className="mb-5">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-foreground flex items-center gap-1.5 text-sm font-medium">
                      <CheckSquare size={13} />
                      Subtasks
                      {subtasks.length > 0 && (
                        <span className="text-muted-foreground ml-1 text-xs font-normal">
                          {subtasksDone}/{subtasks.length}
                        </span>
                      )}
                    </p>
                    <button
                      disabled={!access.canCreate}
                      type="button"
                      onClick={() => setSubtaskDialogOpen(true)}
                      className="text-muted-foreground hover:text-foreground flex cursor-pointer items-center gap-1 text-xs transition-colors"
                    >
                      <Plus size={12} /> Add
                    </button>
                  </div>

                  {/* Progress bar */}
                  {subtasks.length > 0 && (
                    <div className="bg-border mb-2 h-1 w-full overflow-hidden rounded-full">
                      <div
                        className="bg-success h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.round((subtasksDone / subtasks.length) * 100)}%`,
                        }}
                      />
                    </div>
                  )}

                  {/* Subtask list */}
                  <div className="space-y-1">
                    {subtasks.map((sub) => (
                      <div
                        key={sub.id}
                        className="group hover:bg-secondary/50 flex items-start gap-2 rounded px-2 py-1.5 transition-colors"
                      >
                        <button
                          disabled={!access.canEdit}
                          type="button"
                          onClick={() =>
                            toggleSubtask.mutate(sub.id, {
                              onError: (err) => toast.error(err.message ?? "Failed to update."),
                            })
                          }
                          className="text-muted-foreground hover:text-foreground mt-0.5 shrink-0 transition-colors"
                        >
                          {sub.status === "done" ? (
                            <CheckSquare size={14} className="text-success" />
                          ) : (
                            <Square size={14} />
                          )}
                        </button>
                        <div className="min-w-0 flex-1">
                          <span
                            className={cn(
                              "block text-xs",
                              sub.status === "done"
                                ? "text-muted-foreground line-through"
                                : "text-foreground",
                            )}
                          >
                            {sub.title}
                          </span>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2">
                            {sub.assigneeName && (
                              <span className="text-muted-foreground flex items-center gap-0.5 text-[10px]">
                                <User size={9} /> {sub.assigneeName}
                              </span>
                            )}
                            <RelativeTime
                              iso={sub.createdAt}
                              className="text-muted-foreground text-[10px]"
                            />
                            {(sub.tags ?? []).map((t) => (
                              <span
                                key={t}
                                className={cn(
                                  "rounded-full border px-1.5 py-0 text-[9px] font-medium capitalize",
                                  TAG_COLORS[t] ?? "bg-secondary text-foreground border-border",
                                )}
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        </div>
                        <button
                          disabled={!access.canDelete}
                          type="button"
                          onClick={() =>
                            deleteSubtaskMutation.mutate(sub.id, {
                              onError: (err) => toast.error(err.message ?? "Failed to delete."),
                            })
                          }
                          className="text-muted-foreground hover:text-danger mt-0.5 shrink-0 opacity-0 transition-all group-hover:opacity-100"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Meta */}
                <p className="text-muted-foreground mt-auto pt-2 text-[11px]">
                  Created <RelativeTime iso={task.createdAt} />
                  {task.reporterName ? ` by ${task.reporterName}` : ""}
                </p>
              </div>

              {/* ─── Right pane ─────────────────────────────────────────────── */}
              <TaskDetailHistory
                key={task.id}
                taskId={task.id}
                currentUserId={currentUserId}
                allMembers={allMembers}
                access={access}
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                onPreview={setPreviewFile}
              />
            </div>
          )}
        </div>
        {/* end full-height flex wrapper */}
      </DialogContent>

      {/* Subtask creation dialog */}
      {task && (
        <CreateTaskDialog
          open={subtaskDialogOpen}
          onClose={() => setSubtaskDialogOpen(false)}
          parentTaskId={task.id}
          defaultProjectId={task.projectId}
          onCreated={() => {
            if (taskId) {
              qc.invalidateQueries({
                queryKey: taskDetailKeys.subtasks(taskId),
              });
            }
          }}
        />
      )}

      {task?.projectId && (
        <LogTimeDialog
          open={logTimeOpen}
          onClose={() => setLogTimeOpen(false)}
          onLogged={() => {
            if (task?.id) {
              qc.invalidateQueries({ queryKey: timeEntriesKeys.byTask(task.id) });
            }
          }}
          projectId={task.projectId}
          taskId={task.id}
          taskTitle={task.title}
        />
      )}

      <DeleteTaskDialog
        open={confirmDelete}
        taskTitle={task?.title ?? ""}
        isPending={deleteTaskMutation.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          if (!task) return;
          deleteTaskMutation.mutate(
            { taskId: task.id },
            {
              onSuccess: () => {
                setConfirmDelete(false);
                onClose();
              },
            },
          );
        }}
      />

      {/* File preview modal */}
      {previewFile && <FilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />}
    </Dialog>
  );
}
