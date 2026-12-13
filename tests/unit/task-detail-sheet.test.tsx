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
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import type { ReactNode } from "react";
import type { TaskDetail, TaskComment, TaskAttachment } from "@/core/task-detail/entity";
const mocks = vi.hoisted(() => ({
  records: new Map<string, TaskDetail>(),
  comments: [] as TaskComment[],
  attachments: [] as TaskAttachment[],
  update: vi.fn(),
  createComment: vi.fn(),
  updateComment: vi.fn(),
  deleteComment: vi.fn(),
  upload: vi.fn(),
  saveAttachment: vi.fn(),
  deleteAttachment: vi.fn(),
  toggle: vi.fn(),
  close: vi.fn(),
  fetch: vi.fn(),
  urlUpdate: vi.fn<(tab: string | null) => void>(),
}));
vi.mock("@/core/task-detail/repository", () => ({
  getTaskDetail: vi.fn(async (id: string) => mocks.records.get(id)),
  listComments: vi.fn(async () => ({
    comments: mocks.comments,
    pageInfo: { hasMore: false, nextCursor: null },
  })),
  listActivity: vi.fn(async () => ({
    activity: [
      {
        id: "activity",
        action: "task.created",
        actorName: "Ada",
        createdAt: "2026-12-07T00:00:00Z",
        oldValues: null,
        newValues: null,
      },
    ],
    pageInfo: { hasMore: false, nextCursor: null },
  })),
  listSubtasks: vi.fn(async () => ({ subtasks: [] })),
  listAttachments: vi.fn(async () => ({ attachments: mocks.attachments })),
  createComment: mocks.createComment,
  updateComment: mocks.updateComment,
  deleteComment: mocks.deleteComment,
  getAttachmentSignedParams: vi.fn(async () => ({ taskId: "a", uploadIntentId: "receipt-a" })),
  uploadToCloudinary: mocks.upload,
  saveAttachment: mocks.saveAttachment,
  deleteAttachment: mocks.deleteAttachment,
  createSubtask: vi.fn(),
  toggleSubtask: mocks.toggle,
  deleteSubtask: vi.fn(),
}));
vi.mock("@/core/tasks/repository", () => ({
  updateTask: mocks.update,
  deleteTask: vi.fn(),
  listTasks: vi.fn(),
  createTask: vi.fn(),
  moveTask: vi.fn(),
  reorderTasks: vi.fn(),
  updateTaskAssignees: vi.fn(),
}));
vi.mock("@/core/infrastructure", () => ({
  http: vi.fn(async () => ({ members: [], access: { canCreate: false } })),
}));
vi.mock("@/core/infrastructure/workspace-fetch", () => ({ workspaceFetch: mocks.fetch }));
// Keep actual sheet, dialogs, controls, query hooks and cache. Editor content is
// controlled here; Tiptap/ProseMirror editing itself is outside this extraction.
vi.mock("@/components/ui/tiptap-editor", () => ({
  TiptapEditor: ({
    content,
    onChange,
    placeholder,
    editable = true,
    onSubmit,
    toolbarExtra,
  }: {
    content: string;
    onChange: (html: string) => void;
    placeholder: string;
    editable?: boolean;
    onSubmit?: () => void;
    toolbarExtra?: ReactNode;
  }) => (
    <>
      <textarea
        aria-label={placeholder}
        value={content}
        disabled={!editable}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.ctrlKey) onSubmit?.();
        }}
      />
      {toolbarExtra}
    </>
  ),
}));
vi.mock("@/components/form", () => ({
  TimeEstimateInput: ({
    value,
    onChange,
    disabled,
  }: {
    value: number | null;
    onChange: (n: number | null) => void;
    disabled?: boolean;
  }) => (
    <input
      aria-label="Estimate"
      type="number"
      value={value ?? ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
    />
  ),
}));
vi.mock("@/components/tasks/CreateTaskDialog", () => ({ CreateTaskDialog: () => null }));
vi.mock("@/components/tasks/DeleteTaskDialog", () => ({ DeleteTaskDialog: () => null }));
vi.mock("@/components/time-tracking/LogTimeDialog", () => ({ LogTimeDialog: () => null }));
vi.mock("@/components/time-tracking/TimeEntriesList", () => ({
  TimeEntriesList: () => null,
  timeEntriesKeys: { byTask: (id: string) => ["time-entries", id] },
}));
import { TaskDetailSheet } from "@/components/tasks/TaskDetailSheet";
import { InlineTitle } from "@/components/tasks/detail/TaskDetailFields";
import { useTaskDraft } from "@/components/tasks/detail/useTaskDraft";

const task: TaskDetail = {
  id: "a",
  title: "Task A",
  projectId: "p",
  description: "<p>Original</p>",
  status: "todo",
  priority: null,
  columnId: null,
  columnName: null,
  columnColor: null,
  projectName: "Project",
  assigneeUserId: null,
  assigneeName: null,
  assignees: [],
  reporterUserId: "actor",
  reporterName: "Ada",
  dueDate: null,
  estimateMinutes: null,
  createdAt: "2026-12-07T00:00:00Z",
  updatedAt: "2026-12-07T00:00:00Z",
  refNumber: "CF-A",
  tags: [],
  access: { visible: true, canCreate: true, canEdit: true, canDelete: true },
};
let client: QueryClient;
const commentLabel = "Write a comment… (type @ to mention)";
function Fixture({ id = "a" }: { id?: string }) {
  return (
    <QueryClientProvider client={client}>
      <NuqsTestingAdapter
        hasMemory
        onUrlUpdate={({ searchParams }) => mocks.urlUpdate(searchParams.get("tab"))}
      >
        <TaskDetailSheet taskId={id} onClose={mocks.close} currentUserId="actor" />
      </NuqsTestingAdapter>
    </QueryClientProvider>
  );
}
async function sheet() {
  const result = render(<Fixture />);
  await screen.findByRole("dialog", { name: "Task A" });
  await screen.findByLabelText(commentLabel);
  return result;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.records.clear();
  mocks.records.set("a", structuredClone(task));
  mocks.records.set("b", {
    ...structuredClone(task),
    id: "b",
    title: "Task B",
    description: "<p>Task B</p>",
  });
  mocks.comments = [];
  mocks.attachments = [];
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  mocks.update.mockImplementation(async (id: string, data: Partial<TaskDetail>) => {
    mocks.records.set(id, { ...mocks.records.get(id)!, ...data });
    return { taskId: id };
  });
  mocks.createComment.mockImplementation(async (bodyTask: string, body: string) => {
    mocks.comments = [
      {
        id: "new",
        body,
        authorUserId: "actor",
        authorName: "Ada",
        createdAt: "2026-12-07T01:00:00Z",
        updatedAt: "2026-12-07T01:00:00Z",
      },
    ];
    return { commentId: bodyTask + "-new" };
  });
  mocks.updateComment.mockImplementation(async (_task: string, id: string, body: string) => {
    mocks.comments = mocks.comments.map((c) => (c.id === id ? { ...c, body } : c));
  });
  mocks.deleteComment.mockImplementation(async (_task: string, id: string) => {
    mocks.comments = mocks.comments.filter((c) => c.id !== id);
  });
  mocks.upload.mockResolvedValue({ publicId: "key", secureUrl: "https://cdn.example/new" });
  mocks.saveAttachment.mockImplementation(async () => {
    mocks.attachments = [attachment];
    return { attachmentId: attachment.id };
  });
  mocks.deleteAttachment.mockImplementation(async () => {
    mocks.attachments = [];
  });
  mocks.fetch.mockResolvedValue(new Response("File contents"));
});
afterEach(() => {
  cleanup();
  client.clear();
});
const attachment: TaskAttachment = {
  id: "file-a",
  fileName: "notes.txt",
  mimeType: "text/plain",
  storageKey: "key",
  storageUrl: "https://cdn.example/a",
  sizeBytes: 10,
  uploaderName: "Ada",
  createdAt: "2026-12-07T01:00:00Z",
};
describe("CF-068 actual task-detail composition", () => {
  it("shares description/property edits, preserves them during refresh and discards together", async () => {
    await sheet();
    fireEvent.change(screen.getByLabelText("Add a description…"), {
      target: { value: "<p>Draft</p>" },
    });
    fireEvent.change(screen.getByLabelText("Estimate"), { target: { value: "90" } });
    await act(async () => {
      client.setQueryData(["task-detail", "a"], { ...task, title: "Refreshed title" });
    });
    expect(screen.getByLabelText("Add a description…")).toHaveValue("<p>Draft</p>");
    expect(screen.getByLabelText("Estimate")).toHaveValue(90);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByLabelText("Add a description…")).toHaveValue(task.description);
    expect(screen.queryByRole("button", { name: "Save Changes" })).toBeNull();
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("keeps edits visible while saving and refreshes the existing detail cache on success", async () => {
    let resolve!: (value: { taskId: string }) => void;
    mocks.update.mockImplementationOnce(
      (id: string, data: Partial<TaskDetail>) =>
        new Promise((r) => {
          resolve = (value) => {
            mocks.records.set(id, { ...task, ...data });
            r(value);
          };
        }),
    );
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await sheet();
    fireEvent.change(screen.getByLabelText("Add a description…"), {
      target: { value: "<p>Saved draft</p>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByLabelText("Add a description…")).toHaveValue("<p>Saved draft</p>");
    await act(async () => resolve({ taskId: "a" }));
    await waitFor(() =>
      expect(client.getQueryData<TaskDetail>(["task-detail", "a"])?.description).toBe(
        "<p>Saved draft</p>",
      ),
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["task-detail", "a"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["tasks"] });
  });
  it("posts comments through the existing hook and clears only after success", async () => {
    await sheet();
    fireEvent.change(screen.getByLabelText(commentLabel), {
      target: { value: "<p>New comment</p>" },
    });
    fireEvent.keyDown(screen.getByLabelText(commentLabel), { key: "Enter", ctrlKey: true });
    await waitFor(() =>
      expect(mocks.createComment).toHaveBeenCalledWith("a", "<p>New comment</p>"),
    );
    expect(await screen.findByText("New comment")).toBeInTheDocument();
    expect(screen.getByLabelText(commentLabel)).toHaveValue("");
  });
  it("retains failed comment drafts and independent task edits", async () => {
    mocks.createComment.mockRejectedValueOnce(new Error("Rejected"));
    await sheet();
    fireEvent.change(screen.getByLabelText("Add a description…"), {
      target: { value: "<p>Unsaved task</p>" },
    });
    fireEvent.change(screen.getByLabelText(commentLabel), {
      target: { value: "<p>Retry comment</p>" },
    });
    fireEvent.keyDown(screen.getByLabelText(commentLabel), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(mocks.createComment).toHaveBeenCalled());
    expect(screen.getByLabelText(commentLabel)).toHaveValue("<p>Retry comment</p>");
    expect(screen.getByLabelText("Add a description…")).toHaveValue("<p>Unsaved task</p>");
  });
  it("renders activity independently and keeps comment drafts across tabs", async () => {
    await sheet();
    const user = userEvent.setup();
    fireEvent.change(screen.getByLabelText(commentLabel), { target: { value: "Draft comment" } });
    await user.click(screen.getByRole("button", { name: "Logs" }));
    // Optimistic panel content can render before the adapter commits the URL.
    // Complete that navigation before starting the return navigation.
    await waitFor(() => expect(mocks.urlUpdate).toHaveBeenLastCalledWith("logs"));
    expect(await screen.findByText(/created this task/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Comments" }));
    await waitFor(() => expect(mocks.urlUpdate).toHaveBeenLastCalledWith(null));
    expect(await screen.findByLabelText(commentLabel)).toHaveValue("Draft comment");
  });
  it("opens a nested attachment preview and returns to the task when closed", async () => {
    mocks.attachments = [attachment];
    await sheet();
    fireEvent.click(screen.getByRole("button", { name: "Files (1)" }));
    const opener = screen.getByRole("button", { name: "Preview notes.txt" });
    const user = userEvent.setup();
    await user.click(opener);
    expect(await screen.findByText("File contents")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "notes.txt" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close file preview" }));
    expect(await screen.findByRole("dialog", { name: "Task A" })).toBeInTheDocument();
    expect(mocks.close).not.toHaveBeenCalled();
    await waitFor(() => expect(opener).toHaveFocus());
    expect(mocks.close).not.toHaveBeenCalled();
  });
  it("edits and deletes only the selected comment through shared cache invalidation", async () => {
    mocks.comments = [
      {
        id: "own",
        body: "<p>Original comment</p>",
        authorUserId: "actor",
        authorName: "Ada",
        createdAt: task.createdAt,
        updatedAt: task.createdAt,
      },
    ];
    await sheet();
    fireEvent.click(await screen.findByRole("button", { name: "Edit comment" }));
    fireEvent.change(screen.getByLabelText("Edit comment…"), {
      target: { value: "<p>Edited comment</p>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Edited comment")).toBeInTheDocument();
    expect(mocks.updateComment).toHaveBeenCalledWith("a", "own", "<p>Edited comment</p>");
    fireEvent.click(screen.getByRole("button", { name: "Delete comment" }));
    await waitFor(() => expect(screen.queryByText("Edited comment")).toBeNull());
    expect(mocks.deleteComment).toHaveBeenCalledWith("a", "own");
  });
  it("uploads and deletes attachments through the existing repository flow", async () => {
    await sheet();
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    const file = new File(["notes"], "notes.txt", { type: "text/plain" });
    fireEvent.change(screen.getByLabelText("Upload task attachment"), {
      target: { files: [file] },
    });
    await screen.findByRole("button", { name: "Preview notes.txt" });
    expect(mocks.upload).toHaveBeenCalledWith(
      file,
      { taskId: "a", uploadIntentId: "receipt-a" },
      { signal: expect.any(AbortSignal) },
    );
    expect(mocks.saveAttachment).toHaveBeenCalledWith(
      "a",
      { fileName: "notes.txt", uploadIntentId: "receipt-a" },
      { signal: expect.any(AbortSignal) },
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete notes.txt" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Preview notes.txt" })).toBeNull(),
    );
    expect(mocks.deleteAttachment).toHaveBeenCalledWith("a", "file-a");
  });
  it("resets private drafts when selecting another task", async () => {
    const { rerender } = await sheet();
    fireEvent.change(screen.getByLabelText(commentLabel), { target: { value: "A-only comment" } });
    fireEvent.change(screen.getByLabelText("Add a description…"), {
      target: { value: "A-only description" },
    });
    rerender(<Fixture id="b" />);
    await screen.findByRole("button", { name: "Task B" });
    expect(screen.getByLabelText(commentLabel)).toHaveValue("");
    expect(screen.getByLabelText("Add a description…")).toHaveValue("<p>Task B</p>");
    expect(screen.queryByText("A-only comment")).toBeNull();
  });
  it("cancels task attachment work from the sheet without finalizing late bytes", async () => {
    let resolve!: (value: { publicId: string; secureUrl: string }) => void;
    mocks.upload.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    await sheet();
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    fireEvent.change(screen.getByLabelText("Upload task attachment"), {
      target: { files: [new File(["text"], "cancel.txt", { type: "text/plain" })] },
    });
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Cancel attachment upload" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Cancel attachment upload" })).toBeNull(),
    );
    await act(async () => resolve({ publicId: "late", secureUrl: "https://cdn.example/late" }));
    expect(mocks.saveAttachment).not.toHaveBeenCalled();
  });
  it("closes an old attachment preview when selecting another task", async () => {
    mocks.attachments = [attachment];
    const { rerender } = await sheet();
    fireEvent.click(screen.getByRole("button", { name: "Files (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview notes.txt" }));
    await screen.findByText("File contents");
    rerender(<Fixture id="b" />);
    await screen.findByRole("dialog", { name: "Task B" });
    expect(screen.queryByRole("dialog", { name: "notes.txt" })).toBeNull();
    expect(screen.queryByText("File contents")).toBeNull();
  });
  it("keeps failed task edits available for correction without changing the cache", async () => {
    mocks.update.mockRejectedValueOnce(new Error("Rejected"));
    await sheet();
    fireEvent.change(screen.getByLabelText("Add a description…"), {
      target: { value: "Retry task edit" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByRole("button", { name: "Save Changes" })).toBeEnabled());
    expect(screen.getByLabelText("Add a description…")).toHaveValue("Retry task edit");
    expect(client.getQueryData<TaskDetail>(["task-detail", "a"])?.description).toBe(
      task.description,
    );
  });
  it("preserves read-only controls after extraction", async () => {
    mocks.records.set("a", {
      ...task,
      access: { visible: true, canCreate: false, canEdit: false, canDelete: false },
    });
    await sheet();
    expect(screen.queryByRole("button", { name: "Task A" })).toBeNull();
    expect(screen.getByLabelText("Add a description…")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    expect(await screen.findByRole("button", { name: "Upload" })).toBeDisabled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe("CF-068 draft identity and title focus", () => {
  it("normalizes legacy assignees, ignores order-only changes and resets across tasks", () => {
    const initial = {
      ...task,
      assignees: [
        { userId: "one", name: null },
        { userId: "two", name: "Two" },
      ],
    };
    const { result, rerender } = renderHook(({ value }) => useTaskDraft(value), {
      initialProps: { value: initial },
    });
    expect(result.current.localAssignees[0].name).toBe("");
    act(() => result.current.setLocalAssignees((prev) => [...prev].reverse()));
    expect(result.current.isDirty).toBe(false);
    act(() => result.current.setLocalDescription("Draft"));
    rerender({ value: { ...initial, title: "Refresh" } });
    expect(result.current.localDescription).toBe("Draft");
    rerender({ value: { ...initial, id: "b" } });
    expect(result.current.localDescription).toBe(task.description);
    expect(result.current.isDirty).toBe(false);
  });
  it("focuses title editing, cancels on Escape, trims on Enter and commits once on blur", async () => {
    const save = vi.fn(),
      user = userEvent.setup();
    render(<InlineTitle value="Task A" editable onSave={save} />);
    await user.click(screen.getByRole("button", { name: "Task A" }));
    expect(screen.getByLabelText("Task title")).toHaveFocus();
    await user.clear(screen.getByLabelText("Task title"));
    await user.type(screen.getByLabelText("Task title"), "Canceled{Escape}");
    expect(save).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Task A" }));
    await user.clear(screen.getByLabelText("Task title"));
    await user.type(screen.getByLabelText("Task title"), "  Renamed  {Enter}");
    expect(save).toHaveBeenCalledExactlyOnceWith("Renamed");
    save.mockClear();
    await user.click(screen.getByRole("button", { name: "Task A" }));
    await user.clear(screen.getByLabelText("Task title"));
    await user.type(screen.getByLabelText("Task title"), "Blur title");
    await user.tab();
    expect(save).toHaveBeenCalledExactlyOnceWith("Blur title");
  });
});
