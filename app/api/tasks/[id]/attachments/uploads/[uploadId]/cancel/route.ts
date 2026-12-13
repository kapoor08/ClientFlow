import { NextResponse } from "next/server";
import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { cancelTaskUpload } from "@/server/task-attachments/uploads";
export const POST = withWorkspaceRequest(async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string; uploadId: string }> },
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id, uploadId } = await params;
    await cancelTaskUpload(userId, id, uploadId);
    return NextResponse.json(
      { canceled: true },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
});
