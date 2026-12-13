import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const mocks = vi.hoisted(() => ({ upload: vi.fn(), remove: vi.fn() }));
vi.mock("@/core/files/useCase", () => ({
  useProjectFiles: () => ({ data: [], isLoading: false }),
  useUploadFile: () => ({ mutateAsync: mocks.upload }),
  useDeleteFile: () => ({ mutateAsync: mocks.remove }),
}));
vi.mock("@/components/files/FileCard", () => ({ FileCard: () => null }));
import { FileUploader } from "@/components/files/FileUploader";
import { PROJECT_UPLOAD_MAX_BYTES } from "@/config/upload-policy";
const limit = PROJECT_UPLOAD_MAX_BYTES / 1024 / 1024;
const oversized = () =>
  new File([new Uint8Array(PROJECT_UPLOAD_MAX_BYTES + 1)], "too-large.pdf", {
    type: "application/pdf",
  });
const valid = (name = "valid.pdf") => new File(["%PDF-fixture"], name, { type: "application/pdf" });
const input = () => screen.getByLabelText("Choose project files") as HTMLInputElement;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.upload.mockResolvedValue({ fileId: "fixture-file" });
});
afterEach(cleanup);

describe("CF-064 per-file selection feedback", () => {
  it("reports each picker rejection while uploading the valid members of a mixed batch", async () => {
    render(<FileUploader projectId="project" canUpload />);
    const first = valid("first.pdf"),
      second = valid("second.pdf"),
      large = oversized(),
      empty = new File([], "empty.pdf");
    fireEvent.change(input(), { target: { files: [first, large, empty, second] } });
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(within(alerts[0]).getByText("too-large.pdf")).toBeTruthy();
    expect(
      within(alerts[0]).getByText(`File is too large. Maximum size: ${limit} MiB.`),
    ).toBeTruthy();
    expect(within(alerts[1]).getByText("empty.pdf")).toBeTruthy();
    expect(within(alerts[1]).getByText("Empty files are not supported.")).toBeTruthy();
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(2));
    expect(mocks.upload.mock.calls.map(([value]) => value.file)).toEqual([first, second]);
    expect(mocks.upload.mock.calls.every(([value]) => value.projectId === "project")).toBe(true);
    await waitFor(() => expect(screen.getAllByText("Uploaded")).toHaveLength(2));
  });

  it("reports mixed drag/drop selections through the same size policy", async () => {
    render(<FileUploader projectId="project" canUpload />);
    const file = valid();
    fireEvent.drop(input().parentElement!, { dataTransfer: { files: [oversized(), file] } });
    expect(screen.getByRole("alert")).toHaveTextContent("too-large.pdf");
    expect(screen.getByRole("alert")).toHaveTextContent(`${limit} MiB`);
    await waitFor(() =>
      expect(mocks.upload).toHaveBeenCalledExactlyOnceWith({
        projectId: "project",
        file,
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("accepts the exact configured byte boundary and rejects one byte above it", async () => {
    render(<FileUploader projectId="project" canUpload />);
    const boundary = new File([new Uint8Array(PROJECT_UPLOAD_MAX_BYTES)], "boundary.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(input(), { target: { files: [boundary, oversized()] } });
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText(new RegExp(`up to ${limit} MiB each`))).toBeTruthy();
    await waitFor(() =>
      expect(mocks.upload).toHaveBeenCalledExactlyOnceWith({
        projectId: "project",
        file: boundary,
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("does not start an upload when every selected file is rejected", () => {
    render(<FileUploader projectId="project" canUpload />);
    fireEvent.change(input(), { target: { files: [oversized(), new File([], "empty.txt")] } });
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("can reselect the same rejected file after dismissing its message", async () => {
    const user = userEvent.setup();
    render(<FileUploader projectId="project" canUpload />);
    const file = oversized();
    await user.upload(input(), file);
    expect(input().value).toBe("");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    await user.click(
      screen.getByRole("button", { name: "Dismiss upload message for too-large.pdf" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    await user.upload(input(), file);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("allows the same valid file to be selected again after an upload failure", async () => {
    const user = userEvent.setup();
    mocks.upload.mockRejectedValueOnce(new Error("Upload unavailable."));
    render(<FileUploader projectId="project" canUpload />);
    const file = valid();
    await user.upload(input(), file);
    await screen.findByText("Upload unavailable.");
    expect(input().value).toBe("");
    await user.upload(input(), file);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(2));
    await screen.findByText("Uploaded");
  });

  it("keeps processing valid files after one upload fails", async () => {
    mocks.upload.mockRejectedValueOnce(new Error("First failed."));
    render(<FileUploader projectId="project" canUpload />);
    const first = valid("first.pdf"),
      second = valid("second.pdf");
    fireEvent.change(input(), { target: { files: [first, second] } });
    await screen.findByText("First failed.");
    await screen.findByText("Uploaded");
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert")).toHaveTextContent("first.pdf");
  });

  it("makes rejection dismissal a named non-submit control", () => {
    render(
      <form>
        <FileUploader projectId="project" canUpload />
      </form>,
    );
    fireEvent.change(input(), { target: { files: [oversized()] } });
    expect(
      screen.getByRole("button", { name: "Dismiss upload message for too-large.pdf" }),
    ).toHaveAttribute("type", "button");
  });

  it("does not offer selection or uploads to a read-only viewer", () => {
    render(<FileUploader projectId="project" canUpload={false} />);
    expect(screen.queryByLabelText("Choose project files")).toBeNull();
    expect(screen.queryByText(/Drop files here/)).toBeNull();
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
