import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { taskColumnUpdateRequestSchema } from "@/schemas/http-requests";
import { readJsonBody } from "@/server/api/request";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { updateBoardColumnForUser, deleteBoardColumnForUser } from "@/server/task-columns";

export const PATCH = withWorkspaceRequest(async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id: columnId } = await params;
    const body = await readJsonBody(
      request,
      taskColumnUpdateRequestSchema,
      MAX_TASK_MUTATION_BYTES,
    );

    const input: {
      name?: string;
      color?: string;
      columnType?: string | null;
      description?: string | null;
    } = {};

    if (body.name !== undefined) input.name = String(body.name);
    if (body.color !== undefined) input.color = String(body.color);
    if (body.columnType !== undefined) {
      input.columnType =
        body.columnType === "none" || body.columnType === null ? null : String(body.columnType);
    }
    if (body.description !== undefined) {
      input.description = body.description === null ? null : String(body.description);
    }

    await updateBoardColumnForUser(userId, columnId, input);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const DELETE = withWorkspaceRequest(async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const { id: columnId } = await params;

    await deleteBoardColumnForUser(userId, columnId);

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
