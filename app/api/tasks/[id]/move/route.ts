import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { readJsonBody } from "@/server/api/request";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { moveTaskColumnForUser } from "@/server/tasks";
import { z } from "zod";

const moveSchema = z.object({
  columnId: z
    .string()
    .min(1)
    .refine((id) => id.trim().length > 0)
    .nullable(),
});

export const PATCH = withWorkspaceRequest(async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id: taskId } = await params;
    const body: unknown = await readJsonBody(request, undefined, MAX_TASK_MUTATION_BYTES);
    const parsed = moveSchema.safeParse(body);
    if (!parsed.success)
      throw new ApiError("columnId must be a non-empty ID or explicitly null.", 422);

    await moveTaskColumnForUser(userId, taskId, parsed.data.columnId);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
