import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
const mocks = vi.hoisted(() => ({ access: vi.fn(), query: vi.fn(), fetch: vi.fn() }));
vi.mock("@/core/time-entries/useAccess", () => ({ useTimeEntryAccess: mocks.access }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: mocks.query,
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/form", () => ({
  DatePicker: () => null,
  parseEstimate: (value: string) => (value === "30m" ? 30 : null),
  minutesToEstimate: (value: number) => `${value}m`,
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children, open }: { children: ReactNode; open: boolean }) =>
    open ? <div>{children}</div> : null,
  DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({
    children,
    value,
    onValueChange,
    disabled,
  }: {
    children: ReactNode;
    value: string;
    onValueChange: (value: string) => void;
    disabled?: boolean;
  }) => (
    <select
      value={value}
      disabled={disabled}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <option value={value}>{children}</option>
  ),
}));
import { LogTimeDialog } from "@/components/time-tracking/LogTimeDialog";
import { TimeEntriesList } from "@/components/time-tracking/TimeEntriesList";
let access: {
  visible: boolean;
  canCreate: boolean;
  canDelete: boolean;
  canReadTasks: boolean;
  canDeleteOthers: boolean;
};
const date = new Date().toISOString();
beforeEach(() => {
  vi.clearAllMocks();
  access = {
    visible: true,
    canCreate: true,
    canDelete: true,
    canReadTasks: true,
    canDeleteOthers: false,
  };
  mocks.access.mockImplementation(() => access);
  mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ entryId: "entry-new" }) });
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.query.mockImplementation(({ queryKey }: { queryKey: string[] }) => {
    if (queryKey[0] === "projects-for-log")
      return {
        data: {
          projects: [
            { id: "project-a", name: "Project A" },
            { id: "project-a2", name: "Project A2" },
          ],
        },
      };
    if (queryKey[0] === "project-tasks-for-log")
      return {
        data: {
          tasks:
            queryKey[1] === "project-a"
              ? [{ id: "task-a", title: "Task A" }]
              : [{ id: "task-a2", title: "Task A2" }],
        },
      };
    return {
      data: {
        entries: [
          {
            id: "entry-a",
            projectId: "project-a",
            taskId: null,
            taskTitle: null,
            userId: "actor-a",
            userName: "Actor A",
            minutes: 30,
            description: null,
            loggedAt: date,
            createdAt: date,
          },
          {
            id: "entry-peer",
            projectId: "project-a",
            taskId: null,
            taskTitle: null,
            userId: "peer-a",
            userName: "Peer",
            minutes: 15,
            description: null,
            loggedAt: date,
            createdAt: date,
          },
        ],
      },
      isLoading: false,
    };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("CF-016 time-entry capability and picker controls", () => {
  it("changing the project clears a previously selected task", async () => {
    render(<LogTimeDialog open onClose={vi.fn()} onLogged={vi.fn()} />);
    const pickers = screen.getAllByRole("combobox");
    fireEvent.change(pickers[0], { target: { value: "project-a" } });
    fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "task-a" } });
    expect((screen.getAllByRole("combobox")[1] as HTMLSelectElement).value).toBe("task-a");
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "project-a2" } });
    expect((screen.getAllByRole("combobox")[1] as HTMLSelectElement).value).toBe("none");
    fireEvent.change(screen.getByPlaceholderText("e.g. 1h 30m, 2d, 45m"), {
      target: { value: "30m" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Log Time" }));
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toMatchObject({
      projectId: "project-a2",
      taskId: null,
      minutes: 30,
    });
  });
  it("logging denial disables submission and query loading", () => {
    access.canCreate = false;
    render(<LogTimeDialog open projectId="project-a" onClose={vi.fn()} onLogged={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Log Time" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("button", { name: "Log Time" }).closest("form")!);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.query.mock.calls.every(([options]) => options.enabled === false)).toBe(true);
  });
  it("hidden tasks disable the optional task picker", () => {
    access.canReadTasks = false;
    render(<LogTimeDialog open projectId="project-a" onClose={vi.fn()} onLogged={vi.fn()} />);
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(
      mocks.query.mock.calls.find(
        ([options]) => options.queryKey[0] === "project-tasks-for-log",
      )![0].enabled,
    ).toBe(false);
  });
  it.each([
    { canDelete: false, canDeleteOthers: false, count: 0 },
    { canDelete: true, canDeleteOthers: false, count: 1 },
    { canDelete: true, canDeleteOthers: true, count: 2 },
  ])("delete controls honor %j", (value) => {
    Object.assign(access, value);
    render(<TimeEntriesList projectId="project-a" currentUserId="actor-a" defaultExpanded />);
    expect(screen.queryAllByTitle("Delete entry")).toHaveLength(value.count);
  });
  it("a hidden time module does not render cached entries", () => {
    access.visible = false;
    const { container } = render(
      <TimeEntriesList projectId="project-a" currentUserId="actor-a" defaultExpanded />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(mocks.query.mock.calls[0][0].enabled).toBe(false);
  });
  it("keeps failed history visible with a retry control", () => {
    const refetch = vi.fn();
    mocks.query.mockReturnValue({ isError: true, isLoading: false, refetch });
    render(<TimeEntriesList projectId="project-a" currentUserId="actor-a" defaultExpanded />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });
  it("keeps navigation available when an older window becomes empty", () => {
    const initial = mocks.query({ queryKey: ["time-entries", "project", "project-a"] });
    initial.data.pageInfo = { hasMore: true, nextCursor: "older" };
    mocks.query.mockImplementation(({ queryKey }: { queryKey: string[] }) =>
      queryKey.at(-1) === "older"
        ? {
            data: {
              entries: [],
              totalMinutes: 120,
              pageInfo: { hasMore: false, nextCursor: null },
            },
          }
        : initial,
    );
    render(<TimeEntriesList projectId="project-a" currentUserId="actor-a" defaultExpanded />);
    fireEvent.click(screen.getByRole("button", { name: "Older entries" }));
    expect(screen.getByRole("button", { name: "Latest entries" })).toBeInTheDocument();
    expect(screen.getByText("120m")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Latest entries" }));
    expect(screen.getAllByTitle("Delete entry")).toHaveLength(1);
  });
  it("a task-bound log cannot bypass hidden-task permission", () => {
    access.canReadTasks = false;
    render(
      <LogTimeDialog
        open
        projectId="project-a"
        taskId="task-a"
        onClose={vi.fn()}
        onLogged={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Log Time" })).toBeDisabled();
  });
});
