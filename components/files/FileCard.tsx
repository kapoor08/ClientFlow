"use client";

import { useState } from "react";
import {
  Archive,
  Download,
  Eye,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Trash2,
} from "lucide-react";
import type { ProjectFile } from "@/core/files/entity";
import { formatBytes } from "@/utils/file";
import { formatDate } from "@/utils/date";
import { FilePreviewModal } from "./FilePreviewModal";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

function getFileIcon(mimeType: string | null) {
  if (!mimeType) return <File size={17} />;
  if (mimeType.startsWith("image/")) return <FileImage size={17} />;
  if (mimeType.startsWith("video/")) return <FileVideo size={17} />;
  if (mimeType === "application/pdf") return <FileText size={17} />;
  if (mimeType.includes("spreadsheet") || mimeType.includes("excel") || mimeType === "text/csv")
    return <FileSpreadsheet size={17} />;
  if (mimeType.includes("word") || mimeType.includes("document") || mimeType.startsWith("text/"))
    return <FileText size={17} />;
  if (mimeType.includes("zip") || mimeType.includes("archive") || mimeType.includes("tar"))
    return <Archive size={17} />;
  return <File size={17} />;
}

function getIconBg(mimeType: string | null): string {
  if (!mimeType) return "bg-muted text-muted-foreground";
  if (mimeType.startsWith("image/")) return "bg-primary/10 text-primary";
  if (mimeType.startsWith("video/")) return "bg-purple-100 text-purple-500";
  if (mimeType === "application/pdf") return "bg-danger/10 text-danger";
  if (mimeType.includes("spreadsheet") || mimeType.includes("excel") || mimeType === "text/csv")
    return "bg-success/10 text-success";
  if (mimeType.includes("word") || mimeType.includes("document")) return "bg-info/10 text-info";
  return "bg-muted text-muted-foreground";
}

type FileCardProps = {
  file: ProjectFile;
  canDelete: boolean;
  onDelete: (fileId: string) => void;
  isDeleting: boolean;
};

export function FileCard({ file, canDelete, onDelete, isDeleting }: FileCardProps) {
  const [previewing, setPreviewing] = useState(false);
  const icon = getFileIcon(file.mimeType);
  const iconBg = getIconBg(file.mimeType);

  return (
    <>
      <div className="group rounded-card border-border bg-card shadow-cf-1 hover:border-primary/20 hover:shadow-cf-2 flex items-center gap-3 border p-3.5 transition-all">
        {/* Icon */}
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconBg}`}>
          {icon}
        </div>

        {/* Info */}
        <div className="min-w-0 flex-1">
          <p className="text-foreground truncate text-sm font-medium" title={file.fileName}>
            {file.fileName}
          </p>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {[formatBytes(file.sizeBytes), formatDate(file.createdAt)].filter(Boolean).join(" · ")}
          </p>
        </div>

        {/* Actions - visible on hover */}
        <TooltipProvider delayDuration={300}>
          <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  onClick={() => setPreviewing(true)}
                  className="text-muted-foreground hover:bg-secondary hover:text-foreground flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors"
                >
                  <Eye size={13} />
                </button>
              </TooltipTrigger>
              <TooltipContent>View</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <a
                  href={file.storageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  download={file.fileName}
                  className="text-muted-foreground hover:bg-secondary hover:text-foreground flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors"
                >
                  <Download size={13} />
                </a>
              </TooltipTrigger>
              <TooltipContent>Download</TooltipContent>
            </Tooltip>

            {canDelete && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    onClick={() => onDelete(file.id)}
                    disabled={isDeleting}
                    className="text-muted-foreground hover:bg-danger/10 hover:text-danger flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors disabled:opacity-40"
                  >
                    <Trash2 size={13} />
                  </button>
                </TooltipTrigger>
                <TooltipContent>Delete</TooltipContent>
              </Tooltip>
            )}
          </div>
        </TooltipProvider>
      </div>

      <FilePreviewModal file={previewing ? file : null} onClose={() => setPreviewing(false)} />
    </>
  );
}
