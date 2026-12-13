import type { HttpOptions } from "@/core/infrastructure/http";
import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";
import { runUpload, type UploadRequestOptions } from "@/core/infrastructure/upload-request";
import { http } from "@/core/infrastructure";
import type { HistoryOptions, HistoryPageInfo } from "@/schemas/history-pagination";
import type {
  TaskDetail,
  TaskComment,
  TaskActivity,
  SubtaskItem,
  TaskAttachment,
  SignedUploadParams,
} from "./entity";

export function getTaskDetail(
  taskId: string,
  request: Pick<HttpOptions, "signal"> = {},
): Promise<TaskDetail> {
  return http<TaskDetail>(`/api/tasks/${taskId}`, request);
}

export function listComments(
  taskId: string,
  options: HistoryOptions = {},
  request: Pick<HttpOptions, "signal"> = {},
): Promise<{ comments: TaskComment[]; pageInfo: HistoryPageInfo }> {
  const query = new URLSearchParams();
  if (options.cursor) query.set("cursor", options.cursor);
  if (options.limit) query.set("limit", String(options.limit));
  return http<{ comments: TaskComment[]; pageInfo: HistoryPageInfo }>(
    `/api/tasks/${taskId}/comments?${query}`,
    request,
  );
}

export function createComment(taskId: string, body: string): Promise<{ commentId: string }> {
  return http<{ commentId: string }>(`/api/tasks/${taskId}/comments`, {
    method: "POST",
    body: { body },
  });
}

export function updateComment(taskId: string, commentId: string, body: string): Promise<void> {
  return http<void>(`/api/tasks/${taskId}/comments/${commentId}`, {
    method: "PATCH",
    body: { body },
  });
}

export function deleteComment(taskId: string, commentId: string): Promise<void> {
  return http<void>(`/api/tasks/${taskId}/comments/${commentId}`, {
    method: "DELETE",
  });
}

export function listActivity(
  taskId: string,
  options: HistoryOptions = {},
  request: Pick<HttpOptions, "signal"> = {},
): Promise<{ activity: TaskActivity[]; pageInfo: HistoryPageInfo }> {
  const query = new URLSearchParams();
  if (options.cursor) query.set("cursor", options.cursor);
  if (options.limit) query.set("limit", String(options.limit));
  return http<{ activity: TaskActivity[]; pageInfo: HistoryPageInfo }>(
    `/api/tasks/${taskId}/activity?${query}`,
    request,
  );
}

// ─── Subtasks ──────────────────────────────────────────────────────────────────

export function listSubtasks(
  taskId: string,
  request: Pick<HttpOptions, "signal"> = {},
): Promise<{ subtasks: SubtaskItem[] }> {
  return http<{ subtasks: SubtaskItem[] }>(`/api/tasks/${taskId}/subtasks`, request);
}

export function createSubtask(taskId: string, title: string): Promise<{ taskId: string }> {
  return http<{ taskId: string }>(`/api/tasks/${taskId}/subtasks`, {
    method: "POST",
    body: { title },
  });
}

export function toggleSubtask(taskId: string, subtaskId: string): Promise<void> {
  return http<void>(`/api/tasks/${taskId}/subtasks/${subtaskId}/toggle`, {
    method: "PATCH",
  });
}

export function deleteSubtask(taskId: string, subtaskId: string): Promise<void> {
  return http<void>(`/api/tasks/${taskId}/subtasks/${subtaskId}`, {
    method: "DELETE",
  });
}

// ─── Attachments ───────────────────────────────────────────────────────────────

export function listAttachments(
  taskId: string,
  request: Pick<HttpOptions, "signal"> = {},
): Promise<{ attachments: TaskAttachment[] }> {
  return http<{ attachments: TaskAttachment[] }>(`/api/tasks/${taskId}/attachments`, request);
}

export function getAttachmentSignedParams(
  taskId: string,
  request: Pick<HttpOptions, "signal"> = {},
  file?: Pick<File, "name" | "type" | "size">,
): Promise<SignedUploadParams> {
  return http<SignedUploadParams>(`/api/tasks/${taskId}/attachments/sign`, {
    ...request,
    method: "POST",
    body: file ? { fileName: file.name, mimeType: file.type || null, sizeBytes: file.size } : {},
  });
}

export function saveAttachment(
  taskId: string,
  data: {
    uploadIntentId: string;
    fileName: string;
  },
  request: Pick<HttpOptions, "signal"> = {},
): Promise<{ attachmentId: string }> {
  return http<{ attachmentId: string }>(`/api/tasks/${taskId}/attachments`, {
    method: "POST",
    body: data,
    signal: request.signal,
  });
}

export function deleteAttachment(taskId: string, attachmentId: string): Promise<void> {
  return http<void>(`/api/tasks/${taskId}/attachments/${attachmentId}`, {
    method: "DELETE",
  });
}

export async function uploadToCloudinary(
  file: File,
  params: SignedUploadParams,
  request: UploadRequestOptions = {},
): Promise<{ publicId: string }> {
  const expected = `/api/tasks/${encodeURIComponent(params.taskId)}/attachments/content`;
  if (params.uploadUrl !== expected) throw new Error("Invalid upload destination.");
  return runUpload(async (signal) => {
    const res = await workspaceFetch(expected, {
      method: "POST",
      headers: {
        "Content-Type": file.type || "application/octet-stream",
        "x-file-name": encodeURIComponent(file.name),
        "x-upload-intent": params.uploadIntentId,
      },
      body: file,
      signal,
    });

    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error ?? "Upload failed.");
    }

    signal.throwIfAborted();
    const data = (await res.json()) as { publicId: string };
    signal.throwIfAborted();
    return data;
  }, request);
}

export function cancelAttachmentUpload(taskId: string, uploadIntentId: string): Promise<void> {
  return http<void>(
    `/api/tasks/${encodeURIComponent(taskId)}/attachments/uploads/${encodeURIComponent(uploadIntentId)}/cancel`,
    { method: "POST" },
  );
}
