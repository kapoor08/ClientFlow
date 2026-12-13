import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { listTaskAttachments, saveTaskAttachment } from "@/server/task-attachments";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { finalizeTaskAttachmentSchema } from "@/schemas/task-attachments";

type RouteContext = { params: Promise<{ id: string }> };

export const GET = withWorkspaceRequest(async function GET(
  _request: NextRequest,
  { params }: RouteContext,
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id } = await params;

    const attachments = await listTaskAttachments(userId, id);
    if (!attachments) throw new ApiError("Task not found.", 404);

    return NextResponse.json({ attachments });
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

    const body = await readJsonBody(request, undefined, MAX_TASK_MUTATION_BYTES);
    const parsed = finalizeTaskAttachmentSchema.safeParse(body);
    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message ?? "Invalid request.";
      throw new ApiError(firstError, 422);
    }

    const result = await saveTaskAttachment(userId, id, parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
