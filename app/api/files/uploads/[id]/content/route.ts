import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { uploadProjectContent } from "@/server/files/content";
export const runtime = "nodejs";
export const maxDuration = 60;
export const POST = withWorkspaceRequest(async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth({ feature: "files" });
    const { id } = await params;
    return NextResponse.json(await uploadProjectContent(userId, id, request), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
