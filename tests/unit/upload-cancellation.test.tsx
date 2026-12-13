import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), saveBranding: vi.fn() }));
vi.mock("@/components/files/FileCard", () => ({ FileCard: () => null }));
vi.mock("@/server/actions/settings-branding", () => ({ saveBrandingAction: mocks.saveBranding }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { FileUploader } from "@/components/files/FileUploader";
import { useUploadFile } from "@/core/files/useCase";
import { useUploadAttachment } from "@/core/task-detail/useCase";
import BrandingForm from "@/components/settings/BrandingForm";
import { beginQueryTransition } from "@/core/infrastructure/query-transition";
let client: QueryClient, transition: ReturnType<typeof beginQueryTransition> | undefined;
let pending: { signal: AbortSignal; resolve: (response: Response) => void }[];
const file = (name = "first.txt") => new File(["text"], name, { type: "text/plain" });
const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const calls = (path: string) => mocks.fetch.mock.calls.filter(([url]) => url === path);
beforeEach(() => {
  vi.clearAllMocks();
  pending = [];
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/files/sign") {
      const body = JSON.parse(init?.body as string);
      return body.folder
        ? json({ uploadUrl: "/api/files/branding-content" })
        : json({
            uploadIntentId: "intent",
            publicId: "public-id",
            uploadUrl: "/api/files/uploads/intent/content",
          });
    }
    if (url === "/api/tasks/task/attachments/sign")
      return json({
        taskId: "task",
        uploadIntentId: "intent",
        publicId: "public-id",
        uploadUrl: "/api/tasks/task/attachments/content",
      });
    if (url.endsWith("/content") || url === "/api/files/branding-content")
      return new Promise<Response>((resolve) =>
        pending.push({ signal: init!.signal as AbortSignal, resolve }),
      );
    if (url.startsWith("/api/files?")) return json({ files: [] });
    return json({ fileId: "saved", attachmentId: "saved" });
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  transition?.restore();
  transition = undefined;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("CF-070 upload workflows and components", () => {
  it("cancels an active project upload and remaining batch, ignores late content and allows a new selection", async () => {
    render(<FileUploader projectId="project" canUpload />, { wrapper });
    fireEvent.change(screen.getByLabelText("Choose project files"), {
      target: { files: [file(), file("second.txt")] },
    });
    await waitFor(() => expect(pending).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Cancel uploads" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Upload canceled"));
    expect(pending[0].signal.aborted).toBe(true);
    await act(async () => pending[0].resolve(json({ publicId: "public-id" })));
    expect(calls("/api/files")).toHaveLength(0);
    expect(calls("/api/files/sign")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Choose project files"), {
      target: { files: [file("retry.txt")] },
    });
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[1].signal.aborted).toBe(false);
    await act(async () => pending[1].resolve(json({ publicId: "public-id" })));
    await waitFor(() => expect(calls("/api/files")).toHaveLength(1));
    expect(
      screen.getAllByRole("status").some((node) => node.textContent?.includes("Uploaded")),
    ).toBe(true);
  });
  it("retires the project queue and transport on project changes", async () => {
    const page = render(<FileUploader projectId="A" canUpload />, { wrapper });
    fireEvent.change(screen.getByLabelText("Choose project files"), {
      target: { files: [file("A-only.txt"), file("never-start.txt")] },
    });
    await waitFor(() => expect(pending).toHaveLength(1));
    page.rerender(<FileUploader projectId="B" canUpload />);
    expect(pending[0].signal.aborted).toBe(true);
    await act(async () => pending[0].resolve(json({ publicId: "public-id" })));
    expect(screen.queryByText("A-only.txt")).toBeNull();
    expect(calls("/api/files/sign")).toHaveLength(1);
    expect(calls("/api/files")).toHaveLength(0);
  });
  it("prevents signing completion from starting byte transfer after cancellation", async () => {
    let resolve!: (response: Response) => void;
    mocks.fetch.mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          resolve = r;
        }),
    );
    const hook = renderHook(() => useUploadFile("project"), { wrapper });
    const controller = new AbortController();
    let work!: Promise<unknown>;
    act(() => {
      work = hook.result.current.mutateAsync({
        projectId: "project",
        file: file(),
        signal: controller.signal,
      });
    });
    const rejection = expect(work).rejects.toMatchObject({ name: "AbortError" });
    await waitFor(() => expect(calls("/api/files/sign")).toHaveLength(1));
    controller.abort();
    await rejection;
    await act(async () =>
      resolve(
        json({
          uploadIntentId: "intent",
          publicId: "public-id",
          uploadUrl: "/api/files/uploads/intent/content",
        }),
      ),
    );
    expect(pending).toHaveLength(0);
    expect(calls("/api/files")).toHaveLength(0);
  });
  it("applies one deadline across the upload workflow", async () => {
    vi.useFakeTimers();
    const hook = renderHook(() => useUploadFile("project"), { wrapper });
    let work!: Promise<unknown>;
    act(() => {
      work = hook.result.current.mutateAsync({ projectId: "project", file: file(), timeoutMs: 25 });
    });
    const rejection = expect(work).rejects.toMatchObject({ name: "TimeoutError" });
    await act(async () => vi.advanceTimersByTimeAsync(25));
    await rejection;
    expect(calls("/api/files")).toHaveLength(0);
    if (pending[0]) expect(pending[0].signal.aborted).toBe(true);
  });
  it("fences canceled finalization responses without claiming to undo server commits", async () => {
    let finalize!: { signal: AbortSignal; resolve: (response: Response) => void };
    mocks.fetch.mockImplementation(async (url: string, init: RequestInit) => {
      if (url === "/api/files/sign")
        return json({
          uploadIntentId: "intent",
          publicId: "public-id",
          uploadUrl: "/api/files/uploads/intent/content",
        });
      if (url.endsWith("/content")) return json({ publicId: "public-id" });
      if (url === "/api/files")
        return new Promise<Response>((resolve) => {
          finalize = { signal: init.signal as AbortSignal, resolve };
        });
      return json({});
    });
    const invalidate = vi.spyOn(client, "invalidateQueries"),
      controller = new AbortController();
    const hook = renderHook(() => useUploadFile("project"), { wrapper });
    let work!: Promise<unknown>;
    act(() => {
      work = hook.result.current.mutateAsync({
        projectId: "project",
        file: file(),
        signal: controller.signal,
      });
    });
    const rejection = expect(work).rejects.toMatchObject({ name: "AbortError" });
    await waitFor(() => expect(finalize).toBeDefined());
    controller.abort();
    await rejection;
    expect(finalize.signal.aborted).toBe(true);
    await act(async () => finalize.resolve(json({ fileId: "may-already-be-committed" })));
    expect(invalidate).not.toHaveBeenCalled();
  });
  it.each(["cancel", "unmount", "caller"])(
    "stops task attachment finalization on %s",
    async (action) => {
      const hook = renderHook(() => useUploadAttachment("task"), { wrapper });
      let work!: Promise<unknown>;
      const caller = new AbortController();
      act(() => {
        work = hook.result.current.mutateAsync({ file: file(), signal: caller.signal });
      });
      const rejection = expect(work).rejects.toMatchObject({ name: "AbortError" });
      await waitFor(() => expect(pending).toHaveLength(1));
      if (action === "cancel") act(() => hook.result.current.cancel());
      else if (action === "caller") caller.abort();
      else hook.unmount();
      await rejection;
      expect(pending[0].signal.aborted).toBe(true);
      await act(async () =>
        pending[0].resolve(json({ publicId: "id", secureUrl: "https://cdn.example/file" })),
      );
      expect(calls("/api/tasks/task/attachments")).toHaveLength(0);
    },
  );
  it("retires uploads before the session/workspace transition completes", async () => {
    const hook = renderHook(() => useUploadAttachment("task"), { wrapper });
    let work!: Promise<unknown>;
    act(() => {
      work = hook.result.current.mutateAsync({ file: file() });
    });
    const rejection = expect(work).rejects.toMatchObject({ name: "AbortError" });
    await waitFor(() => expect(pending).toHaveLength(1));
    act(() => {
      transition = beginQueryTransition();
    });
    expect(pending[0].signal.aborted).toBe(true);
    await rejection;
    await act(async () =>
      pending[0].resolve(json({ publicId: "id", secureUrl: "https://cdn.example/file" })),
    );
    expect(calls("/api/tasks/task/attachments")).toHaveLength(0);
  });
  it("cancels logo upload without publishing a late logo or saving settings", async () => {
    render(<BrandingForm defaultLogoUrl="" defaultBrandColor="#6366f1" canManage />, { wrapper });
    fireEvent.change(screen.getByLabelText("Choose workspace logo"), {
      target: { files: [new File(["png"], "logo.png", { type: "image/png" })] },
    });
    await waitFor(() => expect(pending).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Cancel logo upload" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Cancel logo upload" })).toBeNull(),
    );
    expect(pending[0].signal.aborted).toBe(true);
    await act(async () => pending[0].resolve(json({ logoUrl: "https://cdn.example/retired.png" })));
    expect(screen.queryByDisplayValue("https://cdn.example/retired.png")).toBeNull();
    expect(mocks.saveBranding).not.toHaveBeenCalled();
  });
});
