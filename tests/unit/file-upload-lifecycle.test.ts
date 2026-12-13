// @vitest-environment jsdom
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const api = vi.hoisted(() => ({ sign: vi.fn(), upload: vi.fn(), save: vi.fn(), cancel: vi.fn() }));
vi.mock("@/core/files/repository", () => ({
  getSignedUploadParams: api.sign,
  uploadToCloudinary: api.upload,
  saveFile: api.save,
  cancelUpload: api.cancel,
  listFiles: vi.fn(),
  listAllFiles: vi.fn(),
  deleteFile: vi.fn(),
}));
import { useUploadFile } from "@/core/files/useCase";
const file = new File(["fixture"], "photo.png", { type: "image/png" });
beforeEach(() => {
  vi.clearAllMocks();
  api.sign.mockResolvedValue({
    uploadIntentId: "intent",
    publicId: "asset",
    resourceType: "image",
    overwrite: false,
  });
  api.upload.mockResolvedValue({ publicId: "scope/asset", secureUrl: "https://asset.invalid" });
  api.save.mockResolvedValue({ fileId: "file" });
  api.cancel.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());
function hook() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  return renderHook(() => useUploadFile("project"), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  });
}
describe("project upload intent lifecycle", () => {
  it("posts raw bytes only to the authenticated reserved content endpoint", async () => {
    const provider = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ publicId: "scope/asset" }),
    });
    vi.stubGlobal("fetch", provider);
    const actual =
      await vi.importActual<typeof import("@/core/files/repository")>("@/core/files/repository");
    await actual.uploadToCloudinary(file, {
      uploadUrl: "/api/files/uploads/intent/content",
      maxBytes: 4194304,
      expiresAt: "2030-01-01T00:00:00Z",
      folder: "scope",
      publicId: "scope/asset",
      resourceType: "image",
      uploadIntentId: "intent",
      overwrite: false,
    });
    expect(provider).toHaveBeenCalledWith("/api/files/uploads/intent/content", expect.any(Object));
    expect(provider.mock.calls[0][1].body).toBe(file);
    expect(provider.mock.calls[0][1].headers).toEqual({
      "Content-Type": "image/png",
      "x-file-name": "photo.png",
    });
  });
  it("reserves before upload and includes the intent in finalization", async () => {
    const { result } = hook();
    await act(async () => {
      await expect(result.current.mutateAsync({ projectId: "project", file })).resolves.toEqual({
        fileId: "file",
      });
    });
    expect(api.sign).toHaveBeenCalledWith("project", file, { signal: expect.any(AbortSignal) });
    expect(api.save).toHaveBeenCalledWith(
      expect.objectContaining({ uploadIntentId: "intent", storageKey: "scope/asset" }),
      { signal: expect.any(AbortSignal) },
    );
    expect(api.cancel).not.toHaveBeenCalled();
    const [finalization] = api.save.mock.calls[0];
    expect(Object.keys(finalization).sort()).toEqual([
      "fileName",
      "projectId",
      "storageKey",
      "uploadIntentId",
    ]);
  });
  it("cancels a reservation when provider upload fails", async () => {
    api.upload.mockRejectedValueOnce(new Error("provider failure"));
    const { result } = hook();
    await act(async () => {
      await expect(result.current.mutateAsync({ projectId: "project", file })).rejects.toThrow(
        "provider failure",
      );
    });
    expect(api.cancel).toHaveBeenCalledWith("intent", { signal: expect.any(AbortSignal) });
    expect(api.save).not.toHaveBeenCalled();
  });
  it("awaits finalization so an HTTP rejection also cancels the reservation", async () => {
    api.save.mockRejectedValueOnce(new Error("quota or metadata failure"));
    const { result } = hook();
    await act(async () => {
      await expect(result.current.mutateAsync({ projectId: "project", file })).rejects.toThrow(
        "quota or metadata failure",
      );
    });
    expect(api.cancel).toHaveBeenCalledWith("intent", { signal: expect.any(AbortSignal) });
  });
  it("does not replace the original failure if cancellation is unavailable", async () => {
    const failure = new Error("original failure");
    api.save.mockRejectedValueOnce(failure);
    api.cancel.mockRejectedValueOnce(new Error("cleanup unavailable"));
    const { result } = hook();
    await act(async () => {
      await expect(result.current.mutateAsync({ projectId: "project", file })).rejects.toBe(
        failure,
      );
    });
  });
  it("does not upload when reservation is denied", async () => {
    api.sign.mockRejectedValueOnce(new Error("limit"));
    const { result } = hook();
    await act(async () => {
      await expect(result.current.mutateAsync({ projectId: "project", file })).rejects.toThrow(
        "limit",
      );
    });
    expect(api.upload).not.toHaveBeenCalled();
    expect(api.cancel).not.toHaveBeenCalled();
  });
});
