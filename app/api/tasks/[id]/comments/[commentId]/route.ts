import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { taskCommentSchema } from "@/schemas/task-mutations";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { updateTaskComment, deleteTaskComment } from "@/server/task-comments";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";

type RouteContext = { params: Promise<{ id: string; commentId: string }> };

export const PATCH = withWorkspaceRequest(async function PATCH(
  request: NextRequest,
  { params }: RouteContext,
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id, commentId } = await params;

    const body = await readJsonBody(request, taskCommentSchema, MAX_TASK_MUTATION_BYTES);
    const commentBody = body.body.trim();

    await updateTaskComment(userId, id, commentId, commentBody);
    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const DELETE = withWorkspaceRequest(async function DELETE(
  _request: NextRequest,
  { params }: RouteContext,
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id, commentId } = await params;

    await deleteTaskComment(userId, id, commentId);
    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
