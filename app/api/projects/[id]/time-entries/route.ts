import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { listTimeEntriesForProjectPage, getProjectTimeSummary } from "@/server/time-entries";
import { parseHistoryPagination } from "@/schemas/history-pagination";

type Params = { params: Promise<{ id: string }> };

export const GET = withWorkspaceRequest(async function GET(req: Request, { params }: Params) {
  try {
    const { userId } = await requireAuth({ feature: "projects" });
    const { id } = await params;

    const [entries, summary] = await Promise.all([
      listTimeEntriesForProjectPage(
        userId,
        id,
        parseHistoryPagination(new URL(req.url).searchParams),
      ),
      getProjectTimeSummary(userId, id),
    ]);
    if (entries === null) throw new ApiError("No active organization found.", 403);

    return NextResponse.json({
      entries: entries?.items ?? [],
      pageInfo: entries?.pageInfo,
      summary,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
