// Internal to TaskDetailSheet's client boundary.

import { useRef } from "react";

import { toast } from "sonner";
import { isUploadCanceled, uploadErrorMessage } from "@/core/infrastructure/upload-request";

import { useUploadAttachment, useDeleteAttachment } from "@/core/task-detail/useCase";

import { Paperclip, Trash2, Upload, Download, ZoomIn, Eye } from "lucide-react";

import type { ModulePermissions } from "@/config/role-permissions";

import { FileTypeThumbnail, type PreviewFile } from "./TaskFilePreview";

import type { TaskAttachment } from "@/core/task-detail/entity";
export function TaskAttachmentTab({
  attachments,
  access,
  uploadAttachment,
  deleteAttachmentMutation,
  onPreview,
}: {
  attachments: TaskAttachment[];
  access: ModulePermissions;
  uploadAttachment: ReturnType<typeof useUploadAttachment>;
  deleteAttachmentMutation: ReturnType<typeof useDeleteAttachment>;
  onPreview: (file: PreviewFile) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="flex-1 overflow-y-auto px-4 py-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-muted-foreground text-xs font-medium">
          {attachments.length > 0
            ? `${attachments.length} file${attachments.length !== 1 ? "s" : ""}`
            : "No files yet"}
        </p>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={!access.canEdit || uploadAttachment.isPending}
          className="text-muted-foreground hover:text-foreground flex cursor-pointer items-center gap-1 text-xs transition-colors disabled:opacity-50"
        >
          <Upload size={12} />
          {uploadAttachment.isPending ? "Uploading…" : "Upload"}
        </button>
      </div>
      <input
        aria-label="Upload task attachment"
        disabled={!access.canEdit}
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          uploadAttachment.mutate(
            { file },
            {
              onError: (err) => {
                if (!isUploadCanceled(err)) toast.error(uploadErrorMessage(err));
              },
            },
          );
          e.target.value = "";
        }}
      />
      {attachments.length === 0 ? (
        <div
          className="rounded-card border-border hover:border-foreground/30 flex cursor-pointer flex-col items-center justify-center gap-2 border-2 border-dashed py-10 text-center transition-colors"
          onClick={() => fileInputRef.current?.click()}
        >
          <Paperclip size={20} className="text-muted-foreground/40" />
          <p className="text-muted-foreground text-xs">Click to upload a file</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {attachments.map((att) => {
            const isImage = att.mimeType?.startsWith("image/");
            return (
              <div
                key={att.id}
                className="group rounded-card border-border bg-card relative cursor-pointer overflow-hidden border"
              >
                {isImage && att.storageUrl ? (
                  <button
                    aria-label={`Preview ${att.fileName}`}
                    type="button"
                    className="relative block w-full"
                    onClick={() =>
                      onPreview({
                        id: att.id,
                        src: att.storageUrl!,
                        fileName: att.fileName,
                        mimeType: att.mimeType ?? null,
                        sizeBytes: att.sizeBytes ?? null,
                      })
                    }
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={att.storageUrl}
                      alt={att.fileName}
                      className="h-20 w-full object-cover"
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/25">
                      <ZoomIn
                        size={16}
                        className="text-white opacity-0 drop-shadow transition-opacity group-hover:opacity-100"
                      />
                    </div>
                  </button>
                ) : (
                  <button
                    aria-label={`Preview ${att.fileName}`}
                    type="button"
                    className="group/thumb relative h-20 w-full cursor-pointer overflow-hidden"
                    onClick={() =>
                      att.storageUrl &&
                      onPreview({
                        id: att.id,
                        src: att.storageUrl,
                        fileName: att.fileName,
                        mimeType: att.mimeType ?? null,
                        sizeBytes: att.sizeBytes ?? null,
                      })
                    }
                  >
                    <FileTypeThumbnail mimeType={att.mimeType ?? null} fileName={att.fileName} />
                    {att.storageUrl && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover/thumb:bg-black/10">
                        <Eye
                          size={15}
                          className="text-current opacity-0 drop-shadow transition-opacity group-hover/thumb:opacity-60"
                        />
                      </div>
                    )}
                  </button>
                )}
                <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                  <div className="min-w-0">
                    <p className="text-foreground truncate text-[10px] leading-tight">
                      {att.fileName}
                    </p>
                    {att.sizeBytes && (
                      <p className="text-muted-foreground text-[9px]">
                        {(att.sizeBytes / 1024).toFixed(0)} KB
                      </p>
                    )}
                  </div>
                  <a
                    href={att.storageUrl ?? "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-muted-foreground hover:text-foreground flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded opacity-0 transition-all group-hover:opacity-100"
                    title="Download"
                  >
                    <Download size={11} />
                  </a>
                </div>
                <button
                  aria-label={`Delete ${att.fileName}`}
                  disabled={!access.canDelete}
                  type="button"
                  onClick={() =>
                    deleteAttachmentMutation.mutate(att.id, {
                      onError: (err) => toast.error(err.message ?? "Failed to delete attachment."),
                    })
                  }
                  className="bg-card/80 text-muted-foreground hover:text-danger absolute top-1 right-1 cursor-pointer rounded p-0.5 opacity-0 transition-all group-hover:opacity-100"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
