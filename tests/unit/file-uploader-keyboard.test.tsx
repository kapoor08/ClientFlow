import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const mocks = vi.hoisted(() => ({ upload: vi.fn(), remove: vi.fn() }));
vi.mock("@/core/files/useCase", () => ({
  useProjectFiles: () => ({ data: [], isLoading: false }),
  useUploadFile: () => ({ mutateAsync: mocks.upload }),
  useDeleteFile: () => ({ mutateAsync: mocks.remove }),
}));
vi.mock("@/components/files/FileCard", () => ({ FileCard: () => null }));
import { FileUploader } from "@/components/files/FileUploader";
import { PROJECT_UPLOAD_ACCEPT, PROJECT_UPLOAD_MAX_BYTES } from "@/config/upload-policy";
const picker = () => screen.getByLabelText("Choose project files") as HTMLInputElement;
const trigger = () =>
  screen.getByRole("button", { name: "Drop files here or browse project files" });
const file = () => new File(["%PDF-fixture"], "keyboard.pdf", { type: "application/pdf" });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.upload.mockResolvedValue({ fileId: "fixture" });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CF-065 keyboard-operable upload zone", () => {
  it.each(["{Enter}", " "])(
    "tabs to the native button and activates the picker using %j without submitting",
    async (key) => {
      const user = userEvent.setup(),
        submit = vi.fn((event: React.FormEvent) => event.preventDefault());
      render(
        <form onSubmit={submit}>
          <FileUploader projectId="project" canUpload />
        </form>,
      );
      const click = vi.spyOn(picker(), "click").mockImplementation(() => {});
      await user.tab();
      expect(trigger()).toHaveFocus();
      expect(trigger()).toHaveAttribute("type", "button");
      expect(trigger()).toHaveClass("focus-visible:ring-2", "focus-visible:ring-offset-2");
      expect(trigger()).not.toHaveClass("outline-none");
      await user.keyboard(key);
      expect(click).toHaveBeenCalledOnce();
      expect(submit).not.toHaveBeenCalled();
      // The OS dialog is external to jsdom; model its returned file selection.
      const selected = file();
      fireEvent.change(picker(), { target: { files: [selected] } });
      await waitFor(() =>
        expect(mocks.upload).toHaveBeenCalledExactlyOnceWith({
          projectId: "project",
          file: selected,
          signal: expect.any(AbortSignal),
        }),
      );
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Uploaded"));
      expect(screen.getByRole("status")).toHaveTextContent("keyboard.pdf");
    },
  );

  it("links each button to its own named input and size guidance", () => {
    render(
      <>
        <FileUploader projectId="one" canUpload />
        <FileUploader projectId="two" canUpload />
      </>,
    );
    const buttons = screen.getAllByRole("button", {
      name: "Drop files here or browse project files",
    });
    const inputs = screen.getAllByLabelText("Choose project files");
    expect(new Set(inputs.map((input) => input.id)).size).toBe(2);
    for (let i = 0; i < buttons.length; i++) {
      expect(document.getElementById(buttons[i].getAttribute("aria-controls")!)).toBe(inputs[i]);
      expect(buttons[i]).toHaveAccessibleDescription(
        new RegExp(`up to ${PROJECT_UPLOAD_MAX_BYTES / 1024 / 1024} MiB each`),
      );
      expect(buttons[i].contains(inputs[i])).toBe(false);
      expect(inputs[i]).toHaveAttribute("accept", PROJECT_UPLOAD_ACCEPT);
      expect(inputs[i]).toHaveAttribute("multiple");
    }
  });

  it("does not reopen the picker when input clicks bubble through the drop container", async () => {
    const user = userEvent.setup();
    render(<FileUploader projectId="project" canUpload />);
    const click = vi.spyOn(picker(), "click").mockImplementation(() => {});
    fireEvent.click(picker());
    expect(click).not.toHaveBeenCalled();
    await user.click(trigger());
    expect(click).toHaveBeenCalledOnce();
  });

  it("preserves drag feedback, per-file rejection and live upload/completion status", async () => {
    let finish!: (value: unknown) => void;
    mocks.upload.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(<FileUploader projectId="project" canUpload />);
    const zone = trigger().parentElement!,
      selected = file();
    fireEvent.dragOver(zone);
    expect(zone).toHaveClass("border-primary");
    fireEvent.dragLeave(zone);
    expect(zone).not.toHaveClass("border-primary");
    const large = new File([new Uint8Array(PROJECT_UPLOAD_MAX_BYTES + 1)], "too-large.pdf", {
      type: "application/pdf",
    });
    fireEvent.drop(zone, { dataTransfer: { files: [selected, large] } });
    expect(screen.getByRole("alert")).toHaveTextContent("too-large.pdf");
    expect(screen.getByRole("alert")).toHaveTextContent(
      `Maximum size: ${PROJECT_UPLOAD_MAX_BYTES / 1024 / 1024} MiB`,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Uploading");
    expect(screen.getByRole("status")).toHaveTextContent("keyboard.pdf");
    await act(async () => finish({ fileId: "fixture" }));
    expect(screen.getByRole("status")).toHaveTextContent("Uploaded");
    expect(mocks.upload).toHaveBeenCalledExactlyOnceWith({
      projectId: "project",
      file: selected,
      signal: expect.any(AbortSignal),
    });
  });

  it("leaves selection cancellation inert and keeps focus on the trigger", async () => {
    const user = userEvent.setup();
    render(<FileUploader projectId="project" canUpload />);
    vi.spyOn(picker(), "click").mockImplementation(() => {});
    await user.tab();
    await user.keyboard("{Enter}");
    fireEvent.change(picker(), { target: { files: [] } });
    expect(trigger()).toHaveFocus();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not expose the upload trigger or input to read-only viewers", async () => {
    const user = userEvent.setup();
    render(<FileUploader projectId="project" canUpload={false} />);
    expect(screen.queryByRole("button", { name: /browse project files/ })).toBeNull();
    expect(screen.queryByLabelText("Choose project files")).toBeNull();
    await user.tab();
    expect(document.body).toHaveFocus();
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
