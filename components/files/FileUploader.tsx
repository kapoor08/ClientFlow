"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useUploadLifetime } from "@/core/infrastructure/use-upload-lifetime";
import { isUploadCanceled, uploadErrorMessage } from "@/core/infrastructure/upload-request";
import { Upload, X, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import { cn } from "@/utils/cn";
import { useUploadFile, useDeleteFile, useProjectFiles } from "@/core/files/useCase";
import { FileCard } from "./FileCard";
import { Button } from "@/components/ui/button";
import { PROJECT_UPLOAD_ACCEPT, PROJECT_UPLOAD_MAX_BYTES } from "@/config/upload-policy";

const ACCEPTED_TYPES = PROJECT_UPLOAD_ACCEPT;
const MAX_SIZE_MIB = PROJECT_UPLOAD_MAX_BYTES / 1024 / 1024;
const MAX_SIZE_BYTES = PROJECT_UPLOAD_MAX_BYTES;

type UploadItem = {
  id: string;
  name: string;
  status: "uploading" | "done" | "error" | "canceled";
  error?: string;
};

type FileUploaderProps = {
  projectId: string;
  canUpload: boolean;
};

export function FileUploader({ projectId, canUpload }: FileUploaderProps) {
  return <ProjectFileUploader key={projectId} projectId={projectId} canUpload={canUpload} />;
}

function ProjectFileUploader({ projectId, canUpload }: FileUploaderProps) {
  const lifetime = useUploadLifetime(projectId);
  const completionTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = completionTimers.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<UploadItem[]>([]);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const guidanceId = useId();

  const {
    data: files = [],
    isLoading,
    isPending,
    isError,
    isFetching,
    refetch,
  } = useProjectFiles(projectId);
  const uploadFile = useUploadFile(projectId);
  const deleteFile = useDeleteFile(projectId);

  const processFiles = useCallback(
    async (fileList: FileList | File[]) => {
      if (!canUpload) return;
      const signal = lifetime.signal();
      if (signal.aborted) return;
      const valid = Array.from(fileList).filter((f) => {
        if (f.size > MAX_SIZE_BYTES || f.size === 0) {
          setUploadQueue((q) => [
            ...q,
            {
              id: crypto.randomUUID(),
              name: f.name,
              status: "error",
              error:
                f.size === 0
                  ? "Empty files are not supported."
                  : `File is too large. Maximum size: ${MAX_SIZE_MIB} MiB.`,
            },
          ]);
          return false;
        }
        return true;
      });

      for (const file of valid) {
        if (signal.aborted) break;
        const itemId = crypto.randomUUID();
        setUploadQueue((q) => [...q, { id: itemId, name: file.name, status: "uploading" }]);

        try {
          await uploadFile.mutateAsync({ projectId, file, signal });
          signal.throwIfAborted();
          if (!lifetime.isActive()) return;
          setUploadQueue((q) =>
            q.map((item) => (item.id === itemId ? { ...item, status: "done" } : item)),
          );
          const timer = setTimeout(() => {
            completionTimers.current.delete(timer);
            if (!lifetime.isActive()) return;
            setUploadQueue((q) => q.filter((item) => item.id !== itemId));
          }, 2000);
          completionTimers.current.add(timer);
        } catch (err) {
          if (!lifetime.isActive()) return;
          const message = uploadErrorMessage(err);
          setUploadQueue((q) =>
            q.map((item) =>
              item.id === itemId
                ? {
                    ...item,
                    status: signal.aborted || isUploadCanceled(err) ? "canceled" : "error",
                    error: message,
                  }
                : item,
            ),
          );
        }
      }
    },
    [canUpload, projectId, uploadFile, lifetime],
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (!canUpload) return;
      void processFiles(e.dataTransfer.files);
    },
    [canUpload, processFiles],
  );

  const handleDelete = async (fileId: string) => {
    setDeletingId(fileId);
    try {
      await deleteFile.mutateAsync({ fileId });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Drop zone - only shown to users who can upload */}
      {canUpload && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={cn(
            "rounded-card border-2 border-dashed transition-all",
            isDragging
              ? "border-primary bg-primary/5"
              : "border-border hover:border-primary/40 hover:bg-muted/30",
          )}
        >
          <button
            type="button"
            aria-label="Drop files here or browse project files"
            aria-controls={inputId}
            aria-describedby={guidanceId}
            onClick={() => inputRef.current?.click()}
            className="rounded-card focus-visible:ring-ring focus-visible:ring-offset-background flex w-full cursor-pointer flex-col items-center gap-2 px-6 py-5 text-center focus-visible:ring-2 focus-visible:ring-offset-2"
          >
            <span className="bg-muted flex h-10 w-10 items-center justify-center rounded-full">
              <Upload size={18} className="text-muted-foreground" />
            </span>
            <span>
              <span className="text-foreground block text-sm font-medium">
                Drop files here or{" "}
                <span className="text-primary underline-offset-2 hover:underline">
                  browse project files
                </span>
              </span>
              <span id={guidanceId} className="text-muted-foreground mt-0.5 block text-xs">
                Images, PDFs, documents, spreadsheets - up to {MAX_SIZE_MIB} MiB each
              </span>
            </span>
          </button>
          <input
            id={inputId}
            ref={inputRef}
            type="file"
            aria-label="Choose project files"
            multiple
            accept={ACCEPTED_TYPES}
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = "";
              void processFiles(files);
            }}
          />
        </div>
      )}

      {/* Upload queue */}
      {uploadQueue.some((item) => item.status === "uploading") && (
        <Button type="button" variant="outline" size="sm" onClick={lifetime.cancel}>
          Cancel uploads
        </Button>
      )}
      {uploadQueue.length > 0 && (
        <div className="space-y-2">
          {uploadQueue.map((item) => (
            <div
              key={item.id}
              role={item.status === "error" ? "alert" : "status"}
              aria-atomic="true"
              className="rounded-card border-border bg-card flex items-center gap-3 border px-4 py-2.5"
            >
              {item.status === "uploading" && (
                <Loader2 size={14} className="text-primary shrink-0 animate-spin" />
              )}
              {item.status === "done" && (
                <CheckCircle2 size={14} className="text-success shrink-0" />
              )}
              {item.status === "canceled" && (
                <span className="text-muted-foreground text-xs">Upload canceled</span>
              )}
              {item.status === "error" && (
                <AlertCircle size={14} className="text-danger shrink-0" />
              )}
              <span className="text-foreground min-w-0 flex-1 truncate text-sm">{item.name}</span>
              {(item.status === "uploading" || item.status === "done") && (
                <span className="sr-only">{item.status === "done" ? "Uploaded" : "Uploading"}</span>
              )}
              {item.status === "error" && (
                <span className="text-danger shrink-0 text-xs">{item.error}</span>
              )}
              {item.status !== "uploading" && (
                <button
                  type="button"
                  aria-label={`Dismiss upload message for ${item.name}`}
                  onClick={() => setUploadQueue((q) => q.filter((i) => i.id !== item.id))}
                  className="text-muted-foreground hover:text-foreground shrink-0"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Files list */}
      {isError ? (
        <div
          role="alert"
          className="border-border bg-card rounded-card flex flex-col items-center gap-2 border px-4 py-6 text-center"
        >
          <AlertCircle size={24} className="text-danger" aria-hidden="true" />
          <p className="text-foreground text-sm font-medium">Unable to load project files.</p>
          <p className="text-muted-foreground text-xs">Try again to reload the file list.</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isFetching}
            onClick={() => void refetch({ cancelRefetch: false, throwOnError: false })}
          >
            {isFetching ? "Retrying file list…" : "Retry file list"}
          </Button>
        </div>
      ) : isPending || isLoading ? (
        <div role="status" className="flex items-center justify-center py-10">
          <Loader2 size={20} className="text-muted-foreground animate-spin" />
          <span className="sr-only">Loading project files…</span>
        </div>
      ) : files.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <Upload size={28} className="text-muted-foreground/30" />
          <p className="text-muted-foreground text-sm font-medium">No files yet</p>
          {canUpload && (
            <p className="text-muted-foreground/70 text-xs">
              Upload your first file using the area above.
            </p>
          )}
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {files.map((file) => (
            <FileCard
              key={file.id}
              file={file}
              canDelete={canUpload}
              onDelete={handleDelete}
              isDeleting={deletingId === file.id}
            />
          ))}
        </div>
      )}
    </div>
  );
}
