import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { parsePagePagination } from "@/schemas/pagination";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { listProjectsForUser, createProjectForUser } from "@/server/projects";
import { projectFormSchema } from "@/schemas/projects";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";

export const GET = withWorkspaceRequest(async function GET(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "projects" });
    const { searchParams } = request.nextUrl;

    const query = searchParams.get("q") ?? "";
    const { page, pageSize } = parsePagePagination(searchParams);
    const sort = searchParams.get("sort") ?? "";
    const order = searchParams.get("order") === "asc" ? "asc" : ("desc" as const);
    const clientId = searchParams.get("clientId") ?? undefined;

    const result = await listProjectsForUser(userId, {
      query,
      page,
      pageSize,
      sort,
      order,
      clientId,
    });

    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = withWorkspaceRequest(async function POST(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "projects" });

    const body = await readJsonBody(request);
    if (typeof body.startDate === "string") body.startDate = new Date(body.startDate);
    if (typeof body.dueDate === "string") body.dueDate = new Date(body.dueDate);
    const parsed = projectFormSchema.safeParse(body);

    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message ?? "Invalid request body.";
      throw new ApiError(firstError, 422);
    }

    const result = await createProjectForUser(userId, parsed.data);

    return NextResponse.json({ projectId: result.projectId }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
