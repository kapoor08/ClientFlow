import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { parsePagePagination } from "@/schemas/pagination";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { listTasksForUser, createTaskForUser } from "@/server/tasks";
import { taskFormSchema } from "@/schemas/tasks";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { taskAssigneesSchema } from "@/schemas/task-assignees";

export const GET = withWorkspaceRequest(async function GET(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { searchParams } = request.nextUrl;

    const q = searchParams.get("q") ?? "";
    const assignees = taskAssigneesSchema.safeParse({
      userIds: searchParams.getAll("assigneeUserId"),
    });
    if (!assignees.success) throw new ApiError("Invalid assignee filter.", 422);
    const status = searchParams.get("status") ?? undefined;
    const priority = searchParams.get("priority") ?? undefined;
    const projectId = searchParams.get("projectId") ?? undefined;
    const { page, pageSize } = parsePagePagination(searchParams);
    const order = searchParams.get("order") === "asc" ? "asc" : ("desc" as const);

    const result = await listTasksForUser(userId, {
      q,
      assigneeUserIds: assignees.data.userIds,
      status,
      priority,
      projectId,
      page,
      pageSize,
      order,
    });

    if (!result) throw new ApiError("No active organization found.", 403);

    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = withWorkspaceRequest(async function POST(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });

    const body = await readJsonBody(request, undefined, MAX_TASK_MUTATION_BYTES);
    if (typeof body.dueDate === "string") body.dueDate = new Date(body.dueDate);

    const parsed = taskFormSchema.safeParse(body);
    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message ?? "Invalid request.";
      throw new ApiError(firstError, 422);
    }

    const result = await createTaskForUser(userId, parsed.data);
    return NextResponse.json({ taskId: result.taskId }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
