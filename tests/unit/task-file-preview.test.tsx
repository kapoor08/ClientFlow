import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/core/infrastructure/workspace-fetch", () => ({ workspaceFetch: mocks.fetch }));
import { FilePreviewModal, type PreviewFile } from "@/components/tasks/detail/TaskFilePreview";
const file: PreviewFile = {
  id: "attachment-a",
  src: "https://cdn.example/a",
  fileName: "notes.txt",
  mimeType: "text/plain",
  sizeBytes: 10,
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetch.mockResolvedValue(new Response("Preview text"));
});
afterEach(cleanup);
describe("CF-068 extracted task attachment previews", () => {
  it("uses the workspace proxy for text and escapes markup", async () => {
    mocks.fetch.mockResolvedValue(new Response('<img src=x onerror="attack()">'));
    render(<FilePreviewModal file={file} onClose={vi.fn()} />);
    expect(await screen.findByText('<img src=x onerror="attack()">')).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(mocks.fetch).toHaveBeenCalledWith(
      "/api/tasks/attachments/proxy?id=attachment-a",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
  it.each([403, 404, 500])("hides diagnostics for HTTP %i", async (status) => {
    mocks.fetch.mockResolvedValue(new Response("private diagnostic", { status }));
    render(<FilePreviewModal file={file} onClose={vi.fn()} />);
    expect(await screen.findByText("Unable to load preview.")).toBeInTheDocument();
    expect(screen.queryByText("private diagnostic")).toBeNull();
  });
  it("aborts retired previews and ignores late completion even if transport ignores abort", async () => {
    let resolve!: (value: Response) => void;
    mocks.fetch.mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          resolve = r;
        }),
    );
    const { rerender, unmount } = render(<FilePreviewModal file={file} onClose={vi.fn()} />);
    const signal = mocks.fetch.mock.calls[0][1].signal as AbortSignal;
    rerender(<FilePreviewModal file={{ ...file, id: "attachment-b" }} onClose={vi.fn()} />);
    expect(signal.aborted).toBe(true);
    expect(await screen.findByText("Preview text")).toBeInTheDocument();
    await act(async () => resolve(new Response("Retired response")));
    expect(screen.queryByText("Retired response")).toBeNull();
    unmount();
    expect(mocks.fetch.mock.calls[1][1].signal.aborted).toBe(true);
  });
  it.each([
    ["report.csv", "text/csv", 'name,value\n"Ada, Bob",2', "Ada, Bob"],
    ["readme.md", "text/markdown", "# Heading", "Heading"],
  ])("renders %s without raw HTML", async (fileName, mimeType, text, expected) => {
    mocks.fetch.mockResolvedValue(new Response(text));
    render(<FilePreviewModal file={{ ...file, fileName, mimeType }} onClose={vi.fn()} />);
    expect(await screen.findByText(expected)).toBeInTheDocument();
  });
  it("renders image previews directly and has an accessible close action", async () => {
    const close = vi.fn();
    render(
      <FilePreviewModal
        file={{ ...file, fileName: "photo.png", mimeType: "image/png" }}
        onClose={close}
      />,
    );
    expect(screen.getByRole("img", { name: "photo.png" })).toHaveAttribute("src", file.src);
    expect(mocks.fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close file preview" }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
  });
});
