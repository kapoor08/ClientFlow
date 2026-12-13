// Internal to TaskDetailSheet's client boundary.
import { HistoryPager } from "@/components/shared/HistoryPager";

import { PROJECT_UPLOAD_MAX_BYTES } from "@/config/upload-policy";
import { isUploadCanceled, uploadErrorMessage } from "@/core/infrastructure/upload-request";

import { useState, useEffect, useRef } from "react";

import { toast } from "sonner";
import { cn } from "@/utils/cn";

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";

import { TiptapEditor } from "@/components/ui/tiptap-editor";
import {
  useTaskComments,
  useTaskActivity,
  useCreateComment,
  useUpdateComment,
  useDeleteComment,
  useTaskAttachments,
  useUploadAttachment,
  useDeleteAttachment,
} from "@/core/task-detail/useCase";

import { formatActivityMessage } from "@/core/task-detail/entity";

import { getInitials } from "@/utils/user";

import {
  X,
  Send,
  Paperclip,
  Trash2,
  Pencil,
  Check,
  Download,
  ZoomIn,
  Eye,
  File,
} from "lucide-react";

import type { MemberOption } from "./types";
import type { ModulePermissions } from "@/config/role-permissions";
import { CommentBody } from "./CommentBody";
import { RelativeTime, EditedBadge } from "./TaskDetailFields";
import { FileTypeThumbnail, type PreviewFile } from "./TaskFilePreview";
import { TaskAttachmentTab } from "./TaskAttachmentTab";

export function TaskDetailHistory({
  taskId,
  currentUserId,
  allMembers,
  access,
  activeTab,
  setActiveTab,
  onPreview,
}: {
  taskId: string;
  currentUserId?: string;
  allMembers: MemberOption[];
  access: ModulePermissions;
  activeTab: "comments" | "logs" | "files";
  setActiveTab: (tab: "comments" | "logs" | "files" | null) => unknown;
  onPreview: (file: PreviewFile) => void;
}) {
  const [commentHtml, setCommentHtml] = useState("");
  const [commentKey, setCommentKey] = useState(0);
  const [pendingAttachments, setPendingAttachments] = useState<File[]>([]);
  const [pendingAttachPreviews, setPendingAttachPreviews] = useState<(string | null)[]>([]);
  const [editingPendingAttachments, setEditingPendingAttachments] = useState<File[]>([]);
  const [editingPendingAttachPreviews, setEditingPendingAttachPreviews] = useState<
    (string | null)[]
  >([]);

  const commentAttachRef = useRef<HTMLInputElement>(null);
  const editAttachRef = useRef<HTMLInputElement>(null);
  const feedScrollRef = useRef<HTMLDivElement>(null);

  const commentsHistory = useTaskComments(taskId);
  const { data: commentsData } = commentsHistory;
  const activityHistory = useTaskActivity(taskId);
  const { data: activityData } = activityHistory;
  const createComment = useCreateComment(taskId ?? "");
  const updateComment = useUpdateComment(taskId ?? "");
  const deleteComment = useDeleteComment(taskId ?? "");
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentBody, setEditingCommentBody] = useState("");
  const uploadAttachment = useUploadAttachment(taskId ?? "");
  const deleteAttachmentMutation = useDeleteAttachment(taskId ?? "");

  const { data: attachmentsData } = useTaskAttachments(taskId);
  const comments = commentsHistory.isError ? [] : (commentsData?.comments ?? []);
  const activity = activityHistory.isError ? [] : (activityData?.activity ?? []);
  const attachments = attachmentsData?.attachments ?? [];
  const isCommentEmpty = !commentHtml || commentHtml === "<p></p>" || commentHtml.trim() === "";

  function handleSubmitComment(e?: React.FormEvent) {
    e?.preventDefault();
    if (isCommentEmpty) return;

    createComment.mutate(commentHtml, {
      onSuccess: () => {
        commentsHistory.latest?.();
        setCommentHtml("");
        setCommentKey((k) => k + 1);
      },
      onError: (err) => toast.error(err.message ?? "Failed to post comment."),
    });
  }

  // Merge comments + activity + file uploads for the right sidebar feed
  const feed = [
    ...comments.map((c) => ({
      id: c.id,
      type: "comment" as const,
      actorName: c.authorName,
      actorUserId: c.authorUserId as string | null,
      authorId: c.authorUserId,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      body: c.body,
      action: null as string | null,
      oldValues: null as Record<string, unknown> | null,
      newValues: null as Record<string, unknown> | null,
      fileName: null as string | null,
      mimeType: null as string | null,
      storageUrl: null as string | null,
      sizeBytes: null as number | null,
    })),
    ...activity.map((a) => ({
      id: a.id,
      type: "activity" as const,
      actorName: a.actorName,
      actorUserId: a.actorUserId as string | null,
      createdAt: a.createdAt,
      body: null as string | null,
      action: a.action,
      oldValues: a.oldValues,
      newValues: a.newValues,
      authorId: null as string | null,
      updatedAt: null as string | null,
      fileName: null as string | null,
      mimeType: null as string | null,
      storageUrl: null as string | null,
      sizeBytes: null as number | null,
    })),
    ...attachments.map((a) => ({
      id: `file-${a.id}`,
      type: "file" as const,
      actorName: a.uploaderName,
      actorUserId: null as string | null,
      authorId: null as string | null,
      createdAt: a.createdAt,
      updatedAt: null as string | null,
      body: null as string | null,
      action: null as string | null,
      oldValues: null as Record<string, unknown> | null,
      newValues: null as Record<string, unknown> | null,
      fileName: a.fileName,
      mimeType: a.mimeType,
      storageUrl: a.storageUrl,
      sizeBytes: a.sizeBytes,
    })),
  ].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  // Scroll feed to bottom whenever comments/files are added
  useEffect(() => {
    const el = feedScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [feed.length]);

  return (
    <div className="bg-secondary/20 flex w-120 shrink-0 flex-col overflow-hidden">
      {uploadAttachment.isPending && (
        <button
          type="button"
          className="text-muted-foreground px-4 py-2 text-xs"
          onClick={uploadAttachment.cancel}
        >
          Cancel attachment upload
        </button>
      )}
      {/* Tabs header */}
      <div className="border-border flex items-center gap-0 border-b px-4 pt-3 pb-0">
        {(["comments", "logs", "files"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={cn(
              "cursor-pointer border-b-2 px-3 pt-0.5 pb-2.5 text-xs font-medium capitalize transition-colors",
              activeTab === tab
                ? "border-primary text-primary"
                : "text-muted-foreground hover:text-foreground border-transparent",
            )}
          >
            {tab === "comments"
              ? "Comments"
              : tab === "logs"
                ? "Logs"
                : `Files${attachments.length > 0 ? ` (${attachments.length})` : ""}`}
          </button>
        ))}
      </div>

      {/* Feed - Comments & Logs tabs */}
      {activeTab !== "files" && (
        <div
          ref={feedScrollRef}
          className="scrollbar-thin flex-1 space-y-4 overflow-y-auto px-4 py-4"
        >
          {activeTab === "comments" ? (
            <HistoryPager
              noun="comments"
              pageInfo={commentsData?.pageInfo}
              isOlder={commentsHistory.isOlder ?? false}
              isFetching={commentsHistory.isFetching}
              onOlder={() => commentsHistory.older?.()}
              onNewer={() => commentsHistory.newer?.()}
              onLatest={() => commentsHistory.latest?.()}
              error={commentsHistory.isError}
              onRetry={() => void commentsHistory.refetch()}
            />
          ) : (
            <HistoryPager
              noun="activity"
              pageInfo={activityData?.pageInfo}
              isOlder={activityHistory.isOlder ?? false}
              isFetching={activityHistory.isFetching}
              onOlder={() => activityHistory.older?.()}
              onNewer={() => activityHistory.newer?.()}
              onLatest={() => activityHistory.latest?.()}
              error={activityHistory.isError}
              onRetry={() => void activityHistory.refetch()}
            />
          )}
          {(() => {
            const visibleFeed =
              activeTab === "comments"
                ? feed
                    .filter((i) => i.type === "comment" || i.type === "file")
                    .sort(
                      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
                    )
                : feed
                    .filter((i) => i.type === "activity")
                    .sort(
                      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
                    );
            if (visibleFeed.length === 0) {
              return (
                <p className="text-muted-foreground py-4 text-center text-xs">
                  {activeTab === "comments" ? "No comments yet." : "No activity yet."}
                </p>
              );
            }
            return visibleFeed.map((item) => (
              <div key={item.id} className="group">
                {item.type === "comment" ? (
                  /* ── Comment ── */
                  <div className="flex gap-2.5">
                    {/* Avatar */}
                    <div
                      className={cn(
                        "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px] font-bold",
                        item.actorUserId === currentUserId
                          ? "bg-primary text-primary-foreground"
                          : "bg-primary/10 text-primary",
                      )}
                    >
                      {getInitials(item.actorName)}
                    </div>

                    <div className="min-w-0 flex-1">
                      {/* Name + time + actions */}
                      <div className="mb-1 flex items-center gap-1.5">
                        <span className="text-foreground text-[11px] leading-none font-semibold">
                          {item.actorName ?? "Someone"}
                        </span>
                        <RelativeTime
                          iso={item.createdAt}
                          className="text-muted-foreground text-[10px] leading-none"
                        />
                        {item.updatedAt && item.updatedAt !== item.createdAt && (
                          <EditedBadge updatedAt={item.updatedAt} />
                        )}
                        {currentUserId && item.authorId === currentUserId && (
                          <div className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                            <button
                              aria-label="Edit comment"
                              disabled={!access.canEdit}
                              type="button"
                              onClick={() => {
                                setEditingCommentId(item.id);
                                setEditingCommentBody(item.body ?? "");
                                setEditingPendingAttachments([]);
                                setEditingPendingAttachPreviews([]);
                              }}
                              className="hover:bg-secondary text-muted-foreground hover:text-foreground flex h-5 w-5 cursor-pointer items-center justify-center rounded transition-colors"
                            >
                              <Pencil size={10} />
                            </button>
                            <button
                              aria-label="Delete comment"
                              type="button"
                              onClick={() =>
                                deleteComment.mutate(item.id, {
                                  onError: (err) => toast.error(err.message ?? "Failed to delete."),
                                })
                              }
                              disabled={!access.canDelete || deleteComment.isPending}
                              className="text-muted-foreground flex h-5 w-5 cursor-pointer items-center justify-center rounded transition-colors hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/30"
                            >
                              <Trash2 size={10} />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Body or edit mode */}
                      {editingCommentId === item.id ? (
                        <div className="border-ring/60 bg-background overflow-hidden rounded-lg border shadow-sm">
                          <TiptapEditor
                            editable={access.canEdit}
                            key={`edit-${item.id}`}
                            content={editingCommentBody}
                            minimal
                            members={allMembers.map((m) => ({
                              id: m.userId,
                              name: m.name,
                            }))}
                            onChange={setEditingCommentBody}
                            onSubmit={() => {
                              if (!editingCommentBody.trim() || updateComment.isPending) return;
                              updateComment.mutate(
                                { commentId: item.id, body: editingCommentBody },
                                {
                                  onSuccess: () => setEditingCommentId(null),
                                  onError: (err) => toast.error(err.message),
                                },
                              );
                            }}
                            placeholder="Edit comment…"
                          />
                          <div className="border-border/60 bg-secondary/20 flex items-center justify-between border-t px-2.5 py-1.5">
                            <TooltipProvider delayDuration={300}>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <button
                                    type="button"
                                    disabled={!access.canEdit || uploadAttachment.isPending}
                                    onClick={() => editAttachRef.current?.click()}
                                    className="text-muted-foreground/50 hover:text-foreground hover:bg-secondary flex h-5 w-5 cursor-pointer items-center justify-center rounded transition-colors disabled:opacity-40"
                                  >
                                    <Paperclip size={11} />
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent side="top">
                                  Attach files (max 4 MB each)
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                            <input
                              disabled={!access.canEdit}
                              ref={editAttachRef}
                              type="file"
                              multiple
                              className="hidden"
                              onChange={(e) => {
                                const files = Array.from(e.target.files ?? []);
                                const valid = files.filter((f) => {
                                  if (f.size > PROJECT_UPLOAD_MAX_BYTES) {
                                    toast.error(`"${f.name}" exceeds 4 MB and was skipped.`);
                                    return false;
                                  }
                                  return true;
                                });
                                setEditingPendingAttachments((prev) => [...prev, ...valid]);
                                valid.forEach((file, idx) => {
                                  if (file.type.startsWith("image/")) {
                                    const reader = new FileReader();
                                    reader.onload = (ev) =>
                                      setEditingPendingAttachPreviews((prev) => {
                                        const next = [...prev];
                                        next[editingPendingAttachments.length + idx] = ev.target
                                          ?.result as string;
                                        return next;
                                      });
                                    reader.readAsDataURL(file);
                                  } else {
                                    setEditingPendingAttachPreviews((prev) => {
                                      const next = [...prev];
                                      next[editingPendingAttachments.length + idx] = null;
                                      return next;
                                    });
                                  }
                                });
                                e.target.value = "";
                              }}
                            />
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCommentId(null);
                                  setEditingPendingAttachments([]);
                                  setEditingPendingAttachPreviews([]);
                                }}
                                className="text-muted-foreground hover:text-foreground cursor-pointer rounded border px-2 py-0.5 text-[11px] transition-colors"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  if (editingPendingAttachments.length > 0) {
                                    try {
                                      for (const file of editingPendingAttachments) {
                                        await uploadAttachment.mutateAsync({ file });
                                      }
                                      setEditingPendingAttachments([]);
                                      setEditingPendingAttachPreviews([]);
                                    } catch (err) {
                                      if (!isUploadCanceled(err))
                                        toast.error(uploadErrorMessage(err));
                                      return;
                                    }
                                  }
                                  updateComment.mutate(
                                    { commentId: item.id, body: editingCommentBody },
                                    {
                                      onSuccess: () => setEditingCommentId(null),
                                      onError: (err) => toast.error(err.message),
                                    },
                                  );
                                }}
                                disabled={
                                  !access.canEdit ||
                                  (!editingCommentBody.trim() &&
                                    editingPendingAttachments.length === 0) ||
                                  updateComment.isPending ||
                                  uploadAttachment.isPending
                                }
                                className="bg-primary text-primary-foreground flex cursor-pointer items-center gap-1 rounded px-2.5 py-0.5 text-[11px] font-medium transition-opacity disabled:opacity-50"
                              >
                                <Check size={10} />{" "}
                                {updateComment.isPending || uploadAttachment.isPending
                                  ? "Saving…"
                                  : "Save"}
                              </button>
                            </div>
                          </div>

                          {/* Edit pending attachments preview */}
                          {editingPendingAttachments.length > 0 && (
                            <div className="border-border/60 bg-secondary/10 flex flex-wrap gap-2 border-t px-2.5 py-2">
                              {editingPendingAttachments.map((file, idx) => (
                                <div
                                  key={idx}
                                  className="border-border bg-background relative flex max-w-[180px] items-center gap-1.5 rounded border px-2 py-1 pr-6"
                                >
                                  {editingPendingAttachPreviews[idx] ? (
                                    // eslint-disable-next-line @next/next/no-img-element -- Local FileReader preview, not a remote asset.
                                    <img
                                      src={editingPendingAttachPreviews[idx]!}
                                      alt={file.name}
                                      className="h-6 w-6 shrink-0 rounded object-cover"
                                    />
                                  ) : (
                                    <Paperclip
                                      size={11}
                                      className="text-muted-foreground shrink-0"
                                    />
                                  )}
                                  <div className="min-w-0">
                                    <p className="text-foreground truncate text-[10px] font-medium">
                                      {file.name}
                                    </p>
                                    <p className="text-muted-foreground text-[9px]">
                                      {(file.size / 1024).toFixed(0)} KB
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingPendingAttachments((prev) =>
                                        prev.filter((_, i) => i !== idx),
                                      );
                                      setEditingPendingAttachPreviews((prev) =>
                                        prev.filter((_, i) => i !== idx),
                                      );
                                    }}
                                    className="text-muted-foreground hover:text-danger absolute top-1/2 right-1 flex h-4 w-4 -translate-y-1/2 cursor-pointer items-center justify-center rounded transition-colors"
                                  >
                                    <X size={10} />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <CommentBody
                          html={item.body ?? ""}
                          members={allMembers}
                          className="text-foreground prose prose-sm [&_code]:bg-secondary max-w-none text-xs leading-relaxed [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[11px] [&_p]:my-0 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_strong]:font-semibold"
                        />
                      )}
                    </div>
                  </div>
                ) : item.type === "file" ? (
                  /* ── File upload ── */
                  <div className="flex gap-2.5">
                    <div
                      className={cn(
                        "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px] font-bold",
                        item.actorUserId === currentUserId
                          ? "bg-primary text-primary-foreground"
                          : "bg-primary/10 text-primary",
                      )}
                    >
                      {getInitials(item.actorName)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="mb-1.5 flex items-center gap-1.5">
                        <span className="text-foreground text-[11px] leading-none font-semibold">
                          {item.actorName ?? "Someone"}
                        </span>
                        <span className="text-muted-foreground text-[10px] leading-none">
                          attached a file
                        </span>
                        <RelativeTime
                          iso={item.createdAt}
                          className="text-muted-foreground/60 text-[10px] leading-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            deleteAttachmentMutation.mutate(item.id.replace(/^file-/, ""), {
                              onError: (err) => toast.error(err.message ?? "Failed to delete."),
                            })
                          }
                          disabled={!access.canDelete || deleteAttachmentMutation.isPending}
                          className="text-muted-foreground ml-auto flex h-5 w-5 cursor-pointer items-center justify-center rounded opacity-0 transition-colors group-hover:opacity-100 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/30"
                        >
                          <Trash2 size={10} />
                        </button>
                      </div>
                      {(() => {
                        const isImage = item.mimeType?.startsWith("image/");
                        const canPreview = !!item.storageUrl;
                        return (
                          <div className="group/file border-border bg-card relative w-fit max-w-full overflow-hidden rounded-lg border">
                            {isImage && item.storageUrl ? (
                              <button
                                type="button"
                                className="relative block"
                                onClick={() =>
                                  onPreview({
                                    id: item.id.replace(/^file-/, ""),
                                    src: item.storageUrl!,
                                    fileName: item.fileName ?? "file",
                                    mimeType: item.mimeType ?? null,
                                    sizeBytes: item.sizeBytes ?? null,
                                  })
                                }
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={item.storageUrl}
                                  alt={item.fileName ?? ""}
                                  className="h-32 max-w-55 rounded-t-lg object-cover"
                                />
                                <div className="absolute inset-0 flex items-center justify-center rounded-t-lg bg-black/0 transition-colors group-hover/file:bg-black/25">
                                  <ZoomIn
                                    size={18}
                                    className="text-white opacity-0 drop-shadow transition-opacity group-hover/file:opacity-100"
                                  />
                                </div>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={!canPreview}
                                className="group/thumb relative h-16 w-full cursor-pointer overflow-hidden disabled:cursor-default"
                                onClick={() =>
                                  canPreview &&
                                  onPreview({
                                    id: item.id.replace(/^file-/, ""),
                                    src: item.storageUrl!,
                                    fileName: item.fileName ?? "file",
                                    mimeType: item.mimeType ?? null,
                                    sizeBytes: item.sizeBytes ?? null,
                                  })
                                }
                              >
                                <FileTypeThumbnail
                                  mimeType={item.mimeType ?? null}
                                  fileName={item.fileName ?? "file"}
                                />
                                {canPreview && (
                                  <div className="absolute inset-0 flex cursor-pointer items-center justify-center bg-black/0 transition-colors group-hover/thumb:bg-black/10">
                                    <Eye
                                      size={13}
                                      className="text-current opacity-0 drop-shadow transition-opacity group-hover/thumb:opacity-60"
                                    />
                                  </div>
                                )}
                              </button>
                            )}
                            <div className="border-border/60 flex items-center justify-between gap-2 border-t px-2.5 py-1.5">
                              <div className="min-w-0">
                                <p className="text-foreground max-w-40 truncate text-[10px] leading-tight font-medium">
                                  {item.fileName}
                                </p>
                                {item.sizeBytes && (
                                  <p className="text-muted-foreground text-[9px]">
                                    {(item.sizeBytes / 1024).toFixed(0)} KB
                                  </p>
                                )}
                              </div>
                              <a
                                href={item.storageUrl ?? "#"}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-muted-foreground hover:text-foreground flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors"
                                title="Download"
                              >
                                <Download size={11} />
                              </a>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                ) : (
                  /* ── Activity ── */
                  <div className="flex items-start gap-2">
                    <div
                      className={cn(
                        "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[8px] font-bold",
                        item.actorUserId === currentUserId
                          ? "bg-primary text-primary-foreground"
                          : "bg-secondary text-muted-foreground",
                      )}
                    >
                      {getInitials(item.actorName)}
                    </div>
                    <p className="text-muted-foreground pt-0.5 text-[11px] leading-snug">
                      <span className="text-foreground/80 font-medium">
                        {item.actorName ?? "Someone"}
                      </span>{" "}
                      {formatActivityMessage(item.action ?? "", item.oldValues, item.newValues)}
                      <RelativeTime
                        iso={item.createdAt}
                        className="text-muted-foreground/60 ml-1.5 text-[10px]"
                      />
                    </p>
                  </div>
                )}
              </div>
            ));
          })()}
        </div>
      )}

      {/* Files tab */}
      {activeTab === "files" && (
        <TaskAttachmentTab
          attachments={attachments}
          access={access}
          uploadAttachment={uploadAttachment}
          deleteAttachmentMutation={deleteAttachmentMutation}
          onPreview={onPreview}
        />
      )}

      {/* Comment input - Comments tab only */}
      {activeTab === "comments" && (
        <div className="border-border border-t px-3 py-3">
          <div className="border-input bg-background focus-within:border-ring/60 focus-within:ring-ring/20 overflow-hidden rounded-lg border shadow-sm transition-all focus-within:ring-1">
            <TiptapEditor
              editable={access.canEdit}
              key={commentKey}
              content={commentHtml}
              minimal
              members={allMembers.map((m) => ({
                id: m.userId,
                name: m.name,
              }))}
              onChange={setCommentHtml}
              onSubmit={() => !isCommentEmpty && !createComment.isPending && handleSubmitComment()}
              placeholder="Write a comment… (type @ to mention)"
              className="text-sm"
            />
            <div className="border-border/60 bg-secondary/20 flex items-center justify-between border-t px-2.5 py-1.5">
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground/50 text-[10px] select-none">
                  @ mention · Enter to post
                </span>
                <span className="text-muted-foreground/30 text-[10px] select-none">·</span>
                <TooltipProvider delayDuration={300}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        disabled={!access.canEdit || uploadAttachment.isPending}
                        onClick={() => commentAttachRef.current?.click()}
                        className="text-muted-foreground/50 hover:text-foreground hover:bg-secondary flex h-5 w-5 cursor-pointer items-center justify-center rounded transition-colors disabled:opacity-40"
                      >
                        <Paperclip size={11} />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="top">Attach file (max 4 MB)</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
                <input
                  disabled={!access.canEdit}
                  ref={commentAttachRef}
                  type="file"
                  className="hidden"
                  multiple
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    const valid = files.filter((f) => {
                      if (f.size > PROJECT_UPLOAD_MAX_BYTES) {
                        toast.error(`"${f.name}" exceeds 4 MB and was skipped.`);
                        return false;
                      }
                      return true;
                    });
                    setPendingAttachments((prev) => [...prev, ...valid]);
                    valid.forEach((file, idx) => {
                      if (file.type.startsWith("image/")) {
                        const reader = new FileReader();
                        reader.onload = (ev) =>
                          setPendingAttachPreviews((prev) => {
                            const next = [...prev];
                            next[pendingAttachments.length + idx] = ev.target?.result as string;
                            return next;
                          });
                        reader.readAsDataURL(file);
                      } else {
                        setPendingAttachPreviews((prev) => {
                          const next = [...prev];
                          next[pendingAttachments.length + idx] = null;
                          return next;
                        });
                      }
                    });
                    e.target.value = "";
                  }}
                />
              </div>
              <Button
                size="sm"
                className="h-6 cursor-pointer gap-1 px-2.5 text-[11px]"
                disabled={
                  !access.canEdit ||
                  (isCommentEmpty && pendingAttachments.length === 0) ||
                  createComment.isPending ||
                  uploadAttachment.isPending
                }
                onClick={async () => {
                  if (pendingAttachments.length > 0) {
                    try {
                      for (const file of pendingAttachments) {
                        await uploadAttachment.mutateAsync({ file });
                      }
                      toast.success(
                        `${pendingAttachments.length} file${pendingAttachments.length > 1 ? "s" : ""} attached.`,
                      );
                      setPendingAttachments([]);
                      setPendingAttachPreviews([]);
                    } catch (err) {
                      if (!isUploadCanceled(err)) toast.error(uploadErrorMessage(err));
                      return;
                    }
                  }
                  if (!isCommentEmpty) handleSubmitComment();
                }}
              >
                <Send size={11} />
                {createComment.isPending || uploadAttachment.isPending ? "Posting…" : "Post"}
              </Button>
            </div>

            {/* Pending attachments preview */}
            {pendingAttachments.length > 0 && (
              <div className="border-border/60 bg-secondary/10 flex flex-wrap gap-2 border-t px-2.5 py-2">
                {pendingAttachments.map((file, idx) => (
                  <div
                    key={idx}
                    className="border-border bg-background relative flex max-w-[180px] items-center gap-1.5 rounded border px-2 py-1 pr-6"
                  >
                    {pendingAttachPreviews[idx] ? (
                      // eslint-disable-next-line @next/next/no-img-element -- Local FileReader preview, not a remote asset.
                      <img
                        src={pendingAttachPreviews[idx]!}
                        alt={file.name}
                        className="h-6 w-6 shrink-0 rounded object-cover"
                      />
                    ) : (
                      <Paperclip size={11} className="text-muted-foreground shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-foreground truncate text-[10px] font-medium">
                        {file.name}
                      </p>
                      <p className="text-muted-foreground text-[9px]">
                        {(file.size / 1024).toFixed(0)} KB
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingAttachments((prev) => prev.filter((_, i) => i !== idx));
                        setPendingAttachPreviews((prev) => prev.filter((_, i) => i !== idx));
                      }}
                      className="text-muted-foreground hover:text-danger absolute top-1/2 right-1 flex h-4 w-4 -translate-y-1/2 cursor-pointer items-center justify-center rounded transition-colors"
                    >
                      <X size={10} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
