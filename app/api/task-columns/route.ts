import { DEFAULT_COLUMN_COLOR } from "@/constants/colors";
import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { readJsonBody } from "@/server/api/request";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { listBoardColumnsForUser, createBoardColumnForUser } from "@/server/task-columns";
import { createTaskColumnSchema } from "@/schemas/api-misc";

export const GET = withWorkspaceRequest(async function GET() {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const columns = await listBoardColumnsForUser(userId);
    if (columns === null) {
      return NextResponse.json({ columns: [] });
    }
    return NextResponse.json({ columns });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = withWorkspaceRequest(async function POST(request: Request) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });
    const body = await readJsonBody(request, undefined, MAX_TASK_MUTATION_BYTES);
    const parsed = createTaskColumnSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(parsed.error.issues[0]?.message ?? "Invalid column input.", 422);
    }

    const { name, color = DEFAULT_COLUMN_COLOR, columnType, description } = parsed.data;
    const result = await createBoardColumnForUser(userId, {
      name,
      color,
      columnType: columnType === "none" ? null : (columnType ?? null),
      description: description ?? null,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
