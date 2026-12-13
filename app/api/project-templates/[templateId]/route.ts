import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import {
  updateProjectTemplateForUser,
  deleteProjectTemplateForUser,
} from "@/server/project-templates";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { updateProjectTemplateSchema } from "@/schemas/project-templates";

type Params = { params: Promise<{ templateId: string }> };

export const PATCH = withWorkspaceRequest(async function PATCH(
  request: NextRequest,
  { params }: Params,
) {
  try {
    const { userId } = await requireAuth({ feature: "projects" });
    const { templateId } = await params;
    const body = await readJsonBody(request);
    const parsed = updateProjectTemplateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(parsed.error.issues[0]?.message ?? "Invalid input.", 422);
    }
    await updateProjectTemplateForUser(userId, templateId, parsed.data);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
});

export const DELETE = withWorkspaceRequest(async function DELETE(
  _req: NextRequest,
  { params }: Params,
) {
  try {
    const { userId } = await requireAuth({ feature: "projects" });
    const { templateId } = await params;
    await deleteProjectTemplateForUser(userId, templateId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
