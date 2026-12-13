import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { parsePagePagination } from "@/schemas/pagination";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { listFilesForProject, listAllFilesForUser, saveFileForUser } from "@/server/files";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { finalizeProjectFileSchema } from "@/schemas/files";

export const GET = withWorkspaceRequest(async function GET(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "files" });
    const { searchParams } = request.nextUrl;
    const projectId = searchParams.get("projectId");
    const { page, pageSize } = parsePagePagination(searchParams);

    if (projectId) {
      const { access, files } = await listFilesForProject(userId, projectId);
      if (!access) throw new ApiError("No active organization found.", 403);
      return NextResponse.json({ files });
    }

    // Org-wide listing
    const query = searchParams.get("q") ?? "";

    const result = await listAllFilesForUser(userId, { query, page, pageSize });
    if (!result.access) throw new ApiError("No active organization found.", 403);

    return NextResponse.json({
      files: result.files,
      pagination: result.pagination,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = withWorkspaceRequest(async function POST(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "files" });

    const body = await readJsonBody(request);
    const parsed = finalizeProjectFileSchema.safeParse(body);
    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message ?? "Invalid request.";
      throw new ApiError(firstError, 422);
    }

    const result = await saveFileForUser(userId, parsed.data);

    return NextResponse.json({ fileId: result.fileId }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
