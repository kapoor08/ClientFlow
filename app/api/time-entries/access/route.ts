import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { getTimeEntryAccessForUser } from "@/server/time-entries-access";
export const GET = withWorkspaceRequest(async function GET() {
  try {
    const { userId } = await requireAuth({ feature: "time-tracking" });
    const access = await getTimeEntryAccessForUser(userId);
    if (!access) throw new ApiError("No active organization found.", 403);
    return NextResponse.json({ access }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
