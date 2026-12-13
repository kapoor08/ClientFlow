import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { HttpError } from "@/core/infrastructure";
import { runUpload, type UploadRequestOptions } from "@/core/infrastructure/upload-request";
import { queryTransitionSnapshot } from "@/core/infrastructure/query-transition";
import { notificationKeys } from "@/core/notifications/useCase";
import {
  listFiles,
  listAllFiles,
  saveFile,
  cancelUpload,
  deleteFile,
  getSignedUploadParams,
  uploadToCloudinary,
} from "./repository";
import type { OrgFileListItem, ProjectFile, SaveFileInput, FileMutationResponse } from "./entity";

export const fileKeys = {
  all: ["files"] as const,
  lists: () => [...fileKeys.all, "list"] as const,
  list: (params: object) => [...fileKeys.lists(), params] as const,
  byProject: (projectId: string) => [...fileKeys.all, "project", projectId] as const,
};

export function useProjectFiles(projectId: string): UseQueryResult<ProjectFile[], HttpError> {
  return useQuery({
    queryKey: fileKeys.byProject(projectId),
    queryFn: async ({ signal }) => {
      const res = await listFiles(projectId, { signal });
      return res.files;
    },
    enabled: !!projectId,
  });
}

export type UploadFileInput = {
  projectId: string;
  file: File;
} & UploadRequestOptions;

export function useUploadFile(
  projectId: string,
): UseMutationResult<FileMutationResponse, Error, UploadFileInput> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ projectId: pid, file, ...request }) =>
      runUpload(async (signal) => {
        const params = await getSignedUploadParams(pid, file, { signal });
        try {
          signal.throwIfAborted();
          const { publicId } = await uploadToCloudinary(file, params, { signal });
          signal.throwIfAborted();
          return await saveFile(
            {
              uploadIntentId: params.uploadIntentId,
              projectId: pid,
              storageKey: publicId,
              fileName: file.name,
            } satisfies SaveFileInput,
            { signal },
          );
        } catch (error) {
          // Best effort and independent of the canceled signal. Do not let
          // cleanup delay cancellation; unfinished intents also expire server-side.
          if (!queryTransitionSnapshot().blocked)
            void runUpload(
              (cleanupSignal) => cancelUpload(params.uploadIntentId, { signal: cleanupSignal }),
              { timeoutMs: 5_000 },
            ).catch(() => {});
          throw error;
        }
      }, request),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: fileKeys.byProject(projectId) });
      qc.invalidateQueries({ queryKey: notificationKeys.list() });
    },
  });
}

export function useDeleteFile(
  projectId?: string,
): UseMutationResult<void, HttpError, { fileId: string }> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ fileId }) => deleteFile(fileId),
    onSuccess: () => {
      // Invalidate both the project-scoped and org-wide lists
      qc.invalidateQueries({ queryKey: fileKeys.lists() });
      if (projectId) {
        qc.invalidateQueries({ queryKey: fileKeys.byProject(projectId) });
      }
    },
  });
}

export function useAllFiles(params: {
  q?: string;
  page?: number;
  pageSize?: number;
}): UseQueryResult<OrgFileListItem[], HttpError> {
  return useQuery({
    queryKey: fileKeys.list(params),
    queryFn: async ({ signal }) => {
      const res = await listAllFiles(params, { signal });
      return res.files;
    },
  });
}
