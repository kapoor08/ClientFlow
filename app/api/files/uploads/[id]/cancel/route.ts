import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { getAuthorizedFilesAccess } from "@/server/files/access";
import { cancelProjectUpload } from "@/server/files/uploads";
export const POST = withWorkspaceRequest(async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth({ feature: "files" });
    const access = await getAuthorizedFilesAccess(userId, "create");
    if (!access?.canWrite) throw new ApiError("Forbidden.", 403);
    await cancelProjectUpload(access.organizationId, userId, (await params).id);
    return NextResponse.json(
      { canceled: true },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
});
