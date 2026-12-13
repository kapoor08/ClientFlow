import "server-only";

export class TaskNotFoundError extends Error {
  readonly status = 404;
  readonly code = "TASK_NOT_FOUND";
  constructor() {
    super("Task is unavailable in this workspace.");
    this.name = "TaskNotFoundError";
  }
}

export class TaskReferenceError extends Error {
  readonly status = 422;
  readonly code = "INVALID_TASK_REFERENCE";
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = "TaskReferenceError";
  }
}

export class TaskAssignmentConflictError extends Error {
  readonly status = 409;
  readonly code = "TASK_ASSIGNMENT_CONFLICT";
  constructor() {
    super("Task assignments changed. Refresh and retry.");
  }
}

export function databaseTaskAssignmentError(error: unknown): Error | undefined {
  const seen = new Set<unknown>();
  for (
    let current = error;
    current && typeof current === "object" && !seen.has(current);
    current = (current as { cause?: unknown }).cause
  ) {
    seen.add(current);
    const row = current as { code?: unknown; message?: unknown };
    if (row.code !== "P0001") continue;
    if (row.message === "CF036_TASK_NOT_FOUND") return new TaskNotFoundError();
    if (row.message === "CF036_INVALID_ASSIGNEES")
      return new TaskReferenceError(
        "assigneeUserId",
        "Assignees must be active members of this workspace.",
      );
    if (row.message === "CF037_ASSIGNMENT_INVARIANT") return new TaskAssignmentConflictError();
  }
}
