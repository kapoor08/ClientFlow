import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextRequest, NextResponse } from "next/server";
import { getSignedUploadParamsForTask } from "@/server/task-attachments";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { readJsonBody } from "@/server/api/request";
import { taskAttachmentUploadSchema } from "@/schemas/task-attachments";

type RouteContext = { params: Promise<{ id: string }> };

export const POST = withWorkspaceRequest(async function POST(
  request: NextRequest,
  { params }: RouteContext,
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id } = await params;

    const input = taskAttachmentUploadSchema.parse(await readJsonBody(request));
    const signedParams = await getSignedUploadParamsForTask(userId, id, input);
    return NextResponse.json(signedParams, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
