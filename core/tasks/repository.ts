import type { HttpOptions } from "@/core/infrastructure/http";
import { http } from "@/core/infrastructure";
import type { TaskFilters, TaskListResponse, CreateTaskData, UpdateTaskData } from "./entity";

export async function listTasks(
  filters: TaskFilters = {},
  request: Pick<HttpOptions, "signal"> = {},
): Promise<TaskListResponse> {
  const params = new URLSearchParams();
  for (const id of filters.assigneeUserIds ?? []) params.append("assigneeUserId", id);
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("status", filters.status);
  if (filters.priority) params.set("priority", filters.priority);
  if (filters.projectId) params.set("projectId", filters.projectId);
  if (filters.page && filters.page > 1) params.set("page", String(filters.page));
  if (filters.pageSize) params.set("pageSize", String(filters.pageSize));
  const qs = params.toString();
  return http<TaskListResponse>(`/api/tasks${qs ? `?${qs}` : ""}`, request);
}

export async function createTask(data: CreateTaskData): Promise<{ taskId: string }> {
  return http<{ taskId: string }>("/api/tasks", { method: "POST", body: data });
}

export async function updateTask(
  taskId: string,
  data: UpdateTaskData,
): Promise<{ taskId: string }> {
  return http<{ taskId: string }>(`/api/tasks/${taskId}`, {
    method: "PATCH",
    body: data,
  });
}

export async function deleteTask(taskId: string): Promise<void> {
  return http<void>(`/api/tasks/${taskId}`, { method: "DELETE" });
}

export async function moveTask(taskId: string, columnId: string | null): Promise<void> {
  return http<void>(`/api/tasks/${taskId}/move`, { method: "PATCH", body: { columnId } });
}

export async function reorderTasks(
  columnId: string,
  orderedIds: string[],
  expectedIds: string[],
): Promise<void> {
  return http<void>(`/api/tasks/reorder`, {
    method: "PATCH",
    body: { columnId, orderedIds, expectedIds },
  });
}

export async function updateTaskAssignees(taskId: string, userIds: string[]): Promise<void> {
  return http<void>(`/api/tasks/${taskId}/assignees`, {
    method: "PATCH",
    body: { userIds },
  });
}
