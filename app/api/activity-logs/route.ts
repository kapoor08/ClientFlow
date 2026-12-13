import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { parsePagePagination } from "@/schemas/pagination";
import { NextRequest, NextResponse } from "next/server";
import { listActivityForUser } from "@/server/activity";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";

export const GET = withWorkspaceRequest(async function GET(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "activity-logs" });
    const { searchParams } = request.nextUrl;

    const query = searchParams.get("q") ?? undefined;
    const entityType = searchParams.get("entityType") ?? undefined;
    const dateFrom = searchParams.get("dateFrom") ?? undefined;
    const dateTo = searchParams.get("dateTo") ?? undefined;
    const { page, pageSize } = parsePagePagination(searchParams);

    const result = await listActivityForUser(userId, {
      query,
      entityType,
      dateFrom,
      dateTo,
      page,
      pageSize,
    });

    if (!result) throw new ApiError("No active organization found.", 403);

    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
});
