import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import {
  listTasks,
  createTask,
  updateTask,
  deleteTask,
  moveTask,
  reorderTasks,
  updateTaskAssignees,
} from "./repository";
import type { TaskFilters, TaskListResponse, CreateTaskData, UpdateTaskData } from "./entity";
import type { HttpError } from "@/core/infrastructure";
import { notificationKeys } from "@/core/notifications/useCase";

export const taskKeys = {
  all: ["tasks"] as const,
  list: (filters: TaskFilters) => [...taskKeys.all, "list", filters] as const,
};

export function useTasks(
  filters: TaskFilters = {},
  initialData?: TaskListResponse,
): UseQueryResult<TaskListResponse> {
  return useQuery({
    queryKey: taskKeys.list(filters),
    queryFn: ({ signal }) => listTasks(filters, { signal }),
    staleTime: 30 * 1000,
    initialData,
  });
}

export function useCreateTask(): UseMutationResult<{ taskId: string }, HttpError, CreateTaskData> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createTask,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: taskKeys.all });
      qc.invalidateQueries({ queryKey: notificationKeys.list() });
    },
  });
}

export function useUpdateTask(): UseMutationResult<
  { taskId: string },
  HttpError,
  { taskId: string; data: UpdateTaskData }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, data }) => updateTask(taskId, data),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: taskKeys.all });
      qc.invalidateQueries({ queryKey: ["task-detail", variables.taskId] });
      qc.invalidateQueries({ queryKey: ["task-activity", variables.taskId] });
      qc.invalidateQueries({ queryKey: notificationKeys.list() });
    },
  });
}

export function useDeleteTask(): UseMutationResult<void, HttpError, { taskId: string }> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId }) => deleteTask(taskId),
    onSuccess: () => qc.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

export function useMoveTask(): UseMutationResult<
  void,
  HttpError,
  { taskId: string; columnId: string | null }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, columnId }) => moveTask(taskId, columnId),
    onMutate: () => qc.cancelQueries({ queryKey: taskKeys.all }),
    onSettled: (_data, _error, variables) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: taskKeys.all }),
        qc.invalidateQueries({ queryKey: ["task-detail", variables.taskId] }),
        qc.invalidateQueries({ queryKey: ["task-activity", variables.taskId] }),
      ]),
  });
}

export function useReorderTasks(): UseMutationResult<
  void,
  HttpError,
  { columnId: string; orderedIds: string[]; expectedIds: string[] }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ columnId, orderedIds, expectedIds }) =>
      reorderTasks(columnId, orderedIds, expectedIds),
    onMutate: () => qc.cancelQueries({ queryKey: taskKeys.all }),
    onSettled: () => qc.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

export function useUpdateTaskAssignees(): UseMutationResult<
  void,
  HttpError,
  { taskId: string; userIds: string[] }
> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, userIds }) => updateTaskAssignees(taskId, userIds),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: taskKeys.all });
      qc.invalidateQueries({ queryKey: ["task-detail", variables.taskId] });
      qc.invalidateQueries({ queryKey: ["task-activity", variables.taskId] });
      qc.invalidateQueries({ queryKey: notificationKeys.list() });
    },
  });
}
