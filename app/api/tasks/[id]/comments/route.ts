import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { taskCommentSchema } from "@/schemas/task-mutations";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { listTaskCommentsPage, createTaskComment } from "@/server/task-comments";
import { parseHistoryPagination } from "@/schemas/history-pagination";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";

type RouteContext = { params: Promise<{ id: string }> };

export const GET = withWorkspaceRequest(async function GET(
  request: NextRequest,
  { params }: RouteContext,
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id } = await params;

    const page = await listTaskCommentsPage(
      userId,
      id,
      parseHistoryPagination(request.nextUrl.searchParams),
    );
    if (!page) throw new ApiError("Task not found.", 404);

    return NextResponse.json({ comments: page.items, pageInfo: page.pageInfo });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = withWorkspaceRequest(async function POST(
  request: NextRequest,
  { params }: RouteContext,
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id } = await params;

    const body = await readJsonBody(request, taskCommentSchema, MAX_TASK_MUTATION_BYTES);
    const commentBody = body.body.trim();

    const result = await createTaskComment(userId, id, commentBody);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
