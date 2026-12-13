import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { columnReorderSchema } from "@/schemas/task-mutations";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { readJsonBody } from "@/server/api/request";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { reorderBoardColumnsForUser } from "@/server/task-columns";

export const PATCH = withWorkspaceRequest(async function PATCH(request: Request) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const body = await readJsonBody(request, undefined, MAX_TASK_MUTATION_BYTES);

    const { orderedIds } = columnReorderSchema.parse(body);

    await reorderBoardColumnsForUser(userId, orderedIds);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
