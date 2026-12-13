import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { readJsonBody } from "@/server/api/request";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { reorderTasksInColumnForUser } from "@/server/tasks";
import { taskReorderSchema } from "@/schemas/task-reorder";

export const PATCH = withWorkspaceRequest(async function PATCH(request: Request) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const body = await readJsonBody(request, undefined, MAX_TASK_MUTATION_BYTES);
    const parsed = taskReorderSchema.safeParse(body);
    if (!parsed.success)
      throw new ApiError(parsed.error.issues[0]?.message ?? "Invalid task order.", 422);
    await reorderTasksInColumnForUser(
      userId,
      parsed.data.columnId,
      parsed.data.orderedIds,
      parsed.data.expectedIds,
    );

    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
