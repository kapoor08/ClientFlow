import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextRequest, NextResponse } from "next/server";
import { deleteSubtaskForUser } from "@/server/task-subtasks";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";

type RouteContext = { params: Promise<{ id: string; subtaskId: string }> };

export const DELETE = withWorkspaceRequest(async function DELETE(
  _request: NextRequest,
  { params }: RouteContext,
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id, subtaskId } = await params;

    await deleteSubtaskForUser(userId, subtaskId, id);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
