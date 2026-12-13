import type { HttpOptions } from "@/core/infrastructure/http";
import { workspaceFetch } from "@/core/infrastructure/workspace-fetch";
import { runUpload, type UploadRequestOptions } from "@/core/infrastructure/upload-request";
import { http } from "@/core/infrastructure";
import type {
  FileListResponse,
  FileMutationResponse,
  OrgFileListResponse,
  SaveFileInput,
  SignedUploadParams,
} from "./entity";

export async function getSignedUploadParams(
  projectId: string,
  file: File,
  request: Pick<HttpOptions, "signal"> = {},
): Promise<SignedUploadParams> {
  return http<SignedUploadParams>("/api/files/sign", {
    method: "POST",
    body: { projectId, fileName: file.name, mimeType: file.type || null, sizeBytes: file.size },
    signal: request.signal,
  });
}
export async function cancelUpload(
  uploadIntentId: string,
  request: Pick<HttpOptions, "signal"> = {},
): Promise<void> {
  await http(`/api/files/uploads/${encodeURIComponent(uploadIntentId)}/cancel`, {
    method: "POST",
    signal: request.signal,
  });
}

export async function listFiles(
  projectId: string,
  request: Pick<HttpOptions, "signal"> = {},
): Promise<FileListResponse> {
  return http<FileListResponse>(`/api/files?projectId=${projectId}`, request);
}

export async function listAllFiles(
  params: {
    q?: string;
    page?: number;
    pageSize?: number;
  } = {},
  request: Pick<HttpOptions, "signal"> = {},
): Promise<OrgFileListResponse> {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.page && params.page > 1) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));
  return http<OrgFileListResponse>(`/api/files${qs.toString() ? `?${qs}` : ""}`, request);
}

export async function saveFile(
  data: SaveFileInput,
  request: Pick<HttpOptions, "signal"> = {},
): Promise<FileMutationResponse> {
  return http<FileMutationResponse>("/api/files", {
    method: "POST",
    body: data,
    signal: request.signal,
  });
}

export async function deleteFile(fileId: string): Promise<void> {
  return http<void>(`/api/files/${fileId}`, { method: "DELETE" });
}

export async function uploadToCloudinary(
  file: File,
  params: SignedUploadParams,
  request: UploadRequestOptions = {},
): Promise<{ publicId: string }> {
  // Never send file bytes or session credentials to a caller-controlled URL.
  const expected = `/api/files/uploads/${encodeURIComponent(params.uploadIntentId)}/content`;
  if (params.uploadUrl !== expected) throw new Error("Invalid upload destination.");
  return runUpload(async (signal) => {
    const res = await workspaceFetch(expected, {
      method: "POST",
      headers: {
        "Content-Type": file.type || "application/octet-stream",
        "x-file-name": encodeURIComponent(file.name),
      },
      body: file,
      signal,
    });
    signal.throwIfAborted();

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error((err as { error?: string }).error ?? "Upload failed.");
    }

    const data = (await res.json()) as { publicId: string };
    signal.throwIfAborted();
    if (data.publicId !== params.publicId) throw new Error("Upload identity mismatch.");
    return { publicId: data.publicId };
  }, request);
}
