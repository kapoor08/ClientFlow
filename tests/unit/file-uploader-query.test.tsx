import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
const mocks = vi.hoisted(() => ({ list: vi.fn(), sign: vi.fn(), save: vi.fn(), remove: vi.fn() }));
vi.mock("@/core/files/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/files/repository")>()),
  listFiles: mocks.list,
  getSignedUploadParams: mocks.sign,
  saveFile: mocks.save,
  deleteFile: mocks.remove,
}));
vi.mock("@/components/files/FileCard", () => ({
  FileCard: ({ file }: { file: { fileName: string } }) => (
    <p data-testid="file-card">{file.fileName}</p>
  ),
}));
import { FileUploader } from "@/components/files/FileUploader";
import { fileKeys } from "@/core/files/useCase";
import { HttpError } from "@/core/infrastructure";
import type { FileListResponse, ProjectFile } from "@/core/files/entity";

let client: QueryClient;
const file = (name = "Stored file.pdf", projectId = "project"): ProjectFile => ({
  id: "file",
  projectId,
  storageKey: "fixture",
  storageUrl: "https://example.test/file",
  fileName: name,
  mimeType: "application/pdf",
  sizeBytes: 10,
  createdAt: "2026-12-01T00:00:00Z",
});
function Page({ projectId = "project" }: { projectId?: string }) {
  return (
    <QueryClientProvider client={client}>
      <FileUploader projectId={projectId} canUpload={false} />
    </QueryClientProvider>
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.clearAllMocks();
  onlineManager.setOnline(true);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  onlineManager.setOnline(true);
  expect(mocks.sign).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.remove).not.toHaveBeenCalled();
});

describe("CF-066 recoverable file-list states", () => {
  it("shows a named loading status and renders empty only after a successful empty response", async () => {
    const pending = deferred<FileListResponse>();
    mocks.list.mockReturnValue(pending.promise);
    render(<Page />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading project files");
    expect(screen.queryByText("No files yet")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => pending.resolve({ files: [] }));
    await screen.findByText("No files yet");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry file list" })).toBeNull();
  });

  it.each([
    new Error("Private network diagnostic"),
    new HttpError("Private auth diagnostic", 401),
    new HttpError("Private permission diagnostic", 403),
    new HttpError("Private server diagnostic", 500),
  ])("keeps failure %s distinct from empty data without leaking diagnostics", async (error) => {
    mocks.list.mockRejectedValue(error);
    render(<Page />);
    await screen.findByText("Unable to load project files.");
    expect(screen.getByRole("alert")).toHaveTextContent("Try again to reload the file list.");
    expect(screen.queryByText("No files yet")).toBeNull();
    expect(screen.queryByTestId("file-card")).toBeNull();
    expect(screen.queryByText(error.message)).toBeNull();
    expect(screen.getByRole("button", { name: "Retry file list" })).toBeEnabled();
    expect(screen.queryByLabelText("Choose project files")).toBeNull();
  });

  it("recovers an initial failure through a pending retry into the actual file list", async () => {
    const retry = deferred<FileListResponse>();
    mocks.list.mockRejectedValueOnce(new Error("Unavailable")).mockReturnValueOnce(retry.promise);
    render(<Page />);
    await screen.findByText("Unable to load project files.");
    fireEvent.click(screen.getByRole("button", { name: "Retry file list" }));
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("status")).toHaveTextContent("Loading project files");
    expect(screen.queryByText("No files yet")).toBeNull();
    await act(async () => retry.resolve({ files: [file()] }));
    await screen.findByText("Stored file.pdf");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("No files yet")).toBeNull();
    expect(mocks.list.mock.calls.map(([project]) => project)).toEqual(["project", "project"]);
  });

  it("recovers into a confirmed empty list", async () => {
    mocks.list.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce({ files: [] });
    render(<Page />);
    await screen.findByText("Unable to load project files.");
    fireEvent.click(screen.getByRole("button", { name: "Retry file list" }));
    await screen.findByText("No files yet");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });

  it("remains retryable after repeated failures without an unhandled rejection", async () => {
    mocks.list.mockRejectedValue(new Error("Still unavailable"));
    render(<Page />);
    await screen.findByText("Unable to load project files.");
    fireEvent.click(screen.getByRole("button", { name: "Retry file list" }));
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Retry file list" })).toBeEnabled(),
    );
    expect(screen.queryByText("No files yet")).toBeNull();
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("hides cached cards after a permission failure and disables duplicate retry clicks", async () => {
    const retry = deferred<FileListResponse>();
    mocks.list
      .mockResolvedValueOnce({ files: [file()] })
      .mockRejectedValueOnce(new HttpError("Access revoked", 403))
      .mockReturnValueOnce(retry.promise);
    render(<Page />);
    await screen.findByText("Stored file.pdf");
    await act(async () => {
      await client.invalidateQueries({ queryKey: fileKeys.byProject("project") });
    });
    await screen.findByText("Unable to load project files.");
    expect(screen.queryByTestId("file-card")).toBeNull();
    expect(screen.queryByText("No files yet")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry file list" }));
    const button = await screen.findByRole("button", { name: "Retrying file list…" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(mocks.list).toHaveBeenCalledTimes(3);
    expect(screen.queryByTestId("file-card")).toBeNull();
    await act(async () => retry.resolve({ files: [file("Refreshed file.pdf")] }));
    await screen.findByText("Refreshed file.pdf");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retries only the currently selected project's query", async () => {
    mocks.list
      .mockResolvedValueOnce({ files: [file("Project A file.pdf", "A")] })
      .mockRejectedValueOnce(new Error("B unavailable"))
      .mockResolvedValueOnce({ files: [file("Project B file.pdf", "B")] });
    const view = render(<Page projectId="A" />);
    await screen.findByText("Project A file.pdf");
    view.rerender(<Page projectId="B" />);
    expect(screen.queryByText("Project A file.pdf")).toBeNull();
    await screen.findByText("Unable to load project files.");
    fireEvent.click(screen.getByRole("button", { name: "Retry file list" }));
    await screen.findByText("Project B file.pdf");
    expect(mocks.list.mock.calls.map(([project]) => project)).toEqual(["A", "B", "B"]);
  });

  it("does not render an empty result while the first request is paused offline", async () => {
    onlineManager.setOnline(false);
    mocks.list.mockResolvedValue({ files: [] });
    render(<Page />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading project files");
    expect(screen.queryByText("No files yet")).toBeNull();
    expect(mocks.list).not.toHaveBeenCalled();
    act(() => onlineManager.setOnline(true));
    await screen.findByText("No files yet");
    expect(mocks.list).toHaveBeenCalledOnce();
  });
});
