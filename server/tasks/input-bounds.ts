import "server-only";
import { taskInputBoundsSchema } from "@/schemas/tasks";
import { TaskReferenceError } from "./errors";

export function assertTaskInputBounds(input: unknown): void {
  const result = taskInputBoundsSchema.safeParse(input);
  if (result.success) return;
  const field = result.error.issues[0]?.path[0];
  if (field === "assigneeUserId" || field === "assigneeUserIds")
    throw new TaskReferenceError(
      "assigneeUserId",
      "Supply valid assignee IDs and at most 500 assignees.",
    );
  throw result.error;
}
