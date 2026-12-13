import { StrictMode, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ModulePermissions } from "@/config/role-permissions";
const mocks = vi.hoisted(() => ({
  tasks: vi.fn(),
  columns: vi.fn(),
  sortable: vi.fn(),
  mutate: vi.fn(),
  dnd: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: mocks.toast, success: vi.fn() } }));
vi.mock("nuqs", () => ({
  useQueryState: (_key: string, options?: { defaultValue?: unknown }) =>
    useState(options?.defaultValue ?? null),
}));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: { members: [] } }) }));
vi.mock("@/components/layout/templates/ListPageLayout", () => ({
  ListPageLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/core/tasks/useCase", () => ({
  useTasks: mocks.tasks,
  useMoveTask: () => ({ mutate: mocks.mutate }),
  useReorderTasks: () => ({ mutate: mocks.mutate }),
  useDeleteTask: () => ({ mutate: mocks.mutate }),
  useUpdateTask: () => ({ mutate: mocks.mutate }),
  useUpdateTaskAssignees: () => ({ mutate: mocks.mutate }),
}));
vi.mock("@/core/task-columns/useCase", () => ({
  useBoardColumns: mocks.columns,
  useDeleteColumn: () => ({ mutate: mocks.mutate }),
  useReorderColumns: () => ({ mutate: mocks.mutate }),
}));
vi.mock("@dnd-kit/core", () => ({
  DndContext: ({ children, ...props }: { children: ReactNode }) => {
    mocks.dnd(props);
    return <div>{children}</div>;
  },
  DragOverlay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PointerSensor: class {},
  useSensor: vi.fn(),
  useSensors: vi.fn(),
}));
vi.mock("@dnd-kit/sortable", () => ({
  SortableContext: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useSortable: mocks.sortable,
  horizontalListSortingStrategy: vi.fn(),
  verticalListSortingStrategy: vi.fn(),
  arrayMove: vi.fn(),
}));
vi.mock("@/components/tasks/TaskCalendarView", () => ({ TaskCalendarView: () => null }));
vi.mock("@/components/tasks", () => ({
  EditColumnDialog: () => null,
  FiltersDrawer: () => null,
  CreateTaskDialog: ({ open }: { open: boolean }) =>
    open ? <div>Task creation dialog</div> : null,
  TaskDetailSheet: () => null,
  DeleteTaskDialog: () => null,
  DeleteColumnDialog: () => null,
  MoveToProjectDialog: () => null,
}));
import TasksPage from "@/app/(protected)/tasks/index";
import { ProjectTasksSection } from "@/components/projects/ProjectTasksSection";
const task = {
  id: "task-a",
  title: "Task A",
  projectId: "project-a",
  projectName: "Project A",
  status: "todo",
  priority: null,
  assigneeUserId: null,
  assigneeName: null,
  assignees: [],
  dueDate: null,
  estimateMinutes: null,
  estimateSetAt: null,
  commentCount: 0,
  attachmentCount: 0,
  createdAt: "2026-11-19T00:00:00.000Z",
  columnId: "column-a",
  position: 0,
  refNumber: "CF-A",
  tags: [],
};
const columns = {
  columns: [
    {
      id: "column-a",
      name: "To Do",
      color: "#ffffff",
      columnType: "todo",
      description: null,
      position: 0,
    },
  ],
};
const pagination = {
  page: 1,
  pageSize: 100,
  total: 1,
  totalPages: 1,
  pageCount: 1,
  hasNextPage: false,
  hasPreviousPage: false,
};
let access: ModulePermissions;
beforeEach(() => {
  vi.clearAllMocks();
  access = { visible: true, canCreate: false, canEdit: false, canDelete: false };
  const responses = new WeakMap<ModulePermissions, unknown>();
  mocks.tasks.mockImplementation(() => {
    if (!responses.has(access))
      responses.set(access, { data: { tasks: [task], pagination, access }, isLoading: false });
    return responses.get(access);
  });
  mocks.columns.mockReturnValue({ data: columns });
  mocks.sortable.mockReturnValue({
    attributes: {},
    listeners: {},
    setNodeRef: vi.fn(),
    transform: null,
    transition: undefined,
    isDragging: false,
  });
});
afterEach(cleanup);
describe("CF-012 task capability controls", () => {
  for (let mask = 0; mask < 8; mask++)
    it(`board honors independent create/edit/delete flags ${mask}`, () => {
      access = {
        visible: true,
        canCreate: !!(mask & 1),
        canEdit: !!(mask & 2),
        canDelete: !!(mask & 4),
      };
      render(
        <TasksPage
          initialData={{ tasks: [task], pagination, access }}
          initialColumns={columns}
          currentUserId="actor"
        />,
      );
      for (const button of screen.getAllByRole("button", { name: "Add Task" }))
        expect(button).toHaveProperty("disabled", !access.canCreate);
      fireEvent.click(screen.getByRole("button", { name: "Column options" }));
      expect(screen.getByRole("button", { name: "Edit Column" })).toHaveProperty(
        "disabled",
        !access.canEdit,
      );
      expect(screen.getByRole("button", { name: "Delete Column" })).toHaveProperty(
        "disabled",
        !access.canDelete,
      );
      fireEvent.click(screen.getByRole("button", { name: "Task options" }));
      expect(screen.getByRole("button", { name: "Move to Project" })).toHaveProperty(
        "disabled",
        !access.canEdit,
      );
      expect(screen.getByRole("button", { name: "Delete Task" })).toHaveProperty(
        "disabled",
        !access.canDelete,
      );
      expect(mocks.sortable.mock.calls.every(([opts]) => opts.disabled === !access.canEdit)).toBe(
        true,
      );
      expect(mocks.mutate).not.toHaveBeenCalled();
    });
  it.each([false, true])("project tasks use their own create permission %s", (canCreate) => {
    access.canCreate = canCreate;
    render(<ProjectTasksSection projectId="project-a" access={access} currentUserId="actor" />);
    expect(!!screen.queryByRole("button", { name: /New Task/ })).toBe(canCreate);
    for (const control of screen.getAllByRole("combobox")) expect(control).toBeDisabled();
  });
});

describe("CF-039 task drag persistence", () => {
  const second = { ...task, id: "task-b", title: "Task B", refNumber: "CF-B", position: 1 };
  const active = { id: task.id, data: { current: { type: "task", task } } };
  const over = { id: second.id, data: { current: { type: "task", task: second } } };
  const handlers = () => mocks.dnd.mock.lastCall![0];
  const titles = () => screen.getAllByText(/^Task [AB]$/).map((element) => element.textContent);
  function board(extraColumn = false) {
    access = { visible: true, canCreate: true, canEdit: true, canDelete: true };
    const data = { tasks: [task, second], pagination, access };
    mocks.tasks.mockReturnValue({ data });
    const boardColumns = extraColumn
      ? {
          columns: [
            ...columns.columns,
            {
              ...columns.columns[0],
              id: "column-b",
              name: "Doing",
              columnType: "in_progress",
              position: 1,
            },
          ],
        }
      : columns;
    mocks.columns.mockReturnValue({ data: boardColumns });
    return render(
      <StrictMode>
        <TasksPage initialData={data} initialColumns={boardColumns} currentUserId="actor" />
      </StrictMode>,
    );
  }
  it("sends one request with the drag-start baseline under Strict Mode", () => {
    board();
    act(() => handlers().onDragStart({ active }));
    act(() => handlers().onDragEnd({ active, over }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0][0]).toEqual({
      columnId: "column-a",
      expectedIds: ["task-a", "task-b"],
      orderedIds: ["task-b", "task-a"],
    });
    expect(titles()).toEqual(["Task B", "Task A"]);
  });
  it("rolls back a rejected optimistic order and prevents overlapping requests", () => {
    board();
    act(() => handlers().onDragStart({ active }));
    act(() => handlers().onDragEnd({ active, over }));
    act(() => handlers().onDragStart({ active }));
    act(() => handlers().onDragEnd({ active, over }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    act(() => {
      mocks.mutate.mock.calls[0][1].onError(new Error("Task order changed."));
      mocks.mutate.mock.calls[0][1].onSettled();
    });
    expect(titles()).toEqual(["Task A", "Task B"]);
    expect(mocks.toast).toHaveBeenCalledWith("Task order changed.");
  });
  it("retains fresher server data when an error callback follows its refetch", () => {
    const view = board();
    act(() => handlers().onDragStart({ active }));
    act(() => handlers().onDragEnd({ active, over }));
    const third = { ...task, id: "task-c", title: "Task C", refNumber: "CF-C" };
    mocks.tasks.mockReturnValue({ data: { tasks: [third, second, task], pagination, access } });
    view.rerender(
      <StrictMode>
        <TasksPage currentUserId="actor" />
      </StrictMode>,
    );
    expect(screen.getByText("Task C")).toBeInTheDocument();
    act(() => {
      mocks.mutate.mock.calls[0][1].onError(new Error("Task order changed."));
      mocks.mutate.mock.calls[0][1].onSettled();
    });
    expect(screen.getByText("Task C")).toBeInTheDocument();
  });
  it("restores a canceled cross-column preview without sending a write", () => {
    board(true);
    act(() => handlers().onDragStart({ active }));
    act(() =>
      handlers().onDragOver({
        active,
        over: { id: "column-b", data: { current: { type: "column" } } },
      }),
    );
    act(() => handlers().onDragCancel());
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(titles()).toEqual(["Task A", "Task B"]);
  });
  it("keeps newly fetched tasks when canceling an older preview", () => {
    const view = board(true);
    act(() => handlers().onDragStart({ active }));
    act(() =>
      handlers().onDragOver({
        active,
        over: { id: "column-b", data: { current: { type: "column" } } },
      }),
    );
    const third = { ...task, id: "task-c", title: "Task C", refNumber: "CF-C" };
    mocks.tasks.mockReturnValue({ data: { tasks: [third, task, second], pagination, access } });
    view.rerender(
      <StrictMode>
        <TasksPage currentUserId="actor" />
      </StrictMode>,
    );
    act(() => handlers().onDragCancel());
    expect(screen.getByText("Task C")).toBeInTheDocument();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("can return from a cross-column preview to reorder its original column", () => {
    board(true);
    act(() => handlers().onDragStart({ active }));
    act(() =>
      handlers().onDragOver({
        active,
        over: { id: "column-b", data: { current: { type: "column" } } },
      }),
    );
    act(() =>
      handlers().onDragOver({
        active,
        over: { id: "column-a", data: { current: { type: "column" } } },
      }),
    );
    act(() => handlers().onDragEnd({ active, over }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({
      columnId: "column-a",
      orderedIds: ["task-b", "task-a"],
    });
  });
});
