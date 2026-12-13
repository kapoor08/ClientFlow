import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { updateTaskAssigneesForUser } from "@/server/task-assignees";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { taskAssigneesSchema } from "@/schemas/task-assignees";

type RouteContext = { params: Promise<{ id: string }> };

export const PATCH = withWorkspaceRequest(async function PATCH(
  request: NextRequest,
  { params }: RouteContext,
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id } = await params;

    const body = await readJsonBody(request, undefined, MAX_TASK_MUTATION_BYTES);
    const parsed = taskAssigneesSchema.safeParse(body);
    if (!parsed.success)
      throw new ApiError(parsed.error.issues[0]?.message ?? "Invalid assignees.", 422);

    await updateTaskAssigneesForUser(userId, id, parsed.data.userIds);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
