import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { listSubtasksForTask, createSubtaskForUser } from "@/server/task-subtasks";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { createSubtaskSchema } from "@/schemas/subtasks";

type RouteContext = { params: Promise<{ id: string }> };

export const GET = withWorkspaceRequest(async function GET(
  _request: NextRequest,
  { params }: RouteContext,
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id } = await params;

    const subtasks = await listSubtasksForTask(userId, id);
    if (!subtasks) throw new ApiError("Task not found.", 404);

    return NextResponse.json({ subtasks });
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
    const parsed = createSubtaskSchema.safeParse(body);
    if (!parsed.success)
      throw new ApiError(parsed.error.issues[0]?.message ?? "Invalid subtask request.", 422);

    const result = await createSubtaskForUser(userId, id, parsed.data.title);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
