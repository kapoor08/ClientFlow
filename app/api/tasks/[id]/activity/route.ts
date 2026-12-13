import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextRequest, NextResponse } from "next/server";
import { listTaskActivityPage } from "@/server/task-comments";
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

    const page = await listTaskActivityPage(
      userId,
      id,
      parseHistoryPagination(request.nextUrl.searchParams),
    );
    if (!page) throw new ApiError("Task not found.", 404);

    return NextResponse.json({ activity: page.items, pageInfo: page.pageInfo });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
