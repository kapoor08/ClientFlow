import "server-only";
import { TaskReferenceError } from "./errors";

export class TaskOrderConflictError extends Error {
  readonly status = 409;
  readonly code = "TASK_ORDER_CONFLICT";
  constructor() {
    super("Task order changed. Refresh and try again.");
  }
}
export function databaseTaskOrderError(error: unknown): Error | undefined {
  const seen = new Set<unknown>();
  for (
    let current = error;
    current && typeof current === "object" && !seen.has(current);
    current = (current as { cause?: unknown }).cause
  ) {
    seen.add(current);
    const row = current as { code?: unknown; message?: unknown };
    if (row.code === "40P01" || row.code === "40001") return new TaskOrderConflictError();
    if (row.code !== "P0001") continue;
    if (row.message === "CF039_ORDER_CONFLICT") return new TaskOrderConflictError();
    if (row.message === "CF039_COLUMN_UNAVAILABLE")
      return new TaskReferenceError("columnId", "Column is unavailable in this workspace.");
    if (row.message === "CF039_INVALID_INPUT")
      return new TaskReferenceError(
        "orderedIds",
        "Supply unique task IDs and their expected order.",
      );
  }
}
