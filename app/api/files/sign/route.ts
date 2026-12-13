import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { getSignedUploadParams, getSignedUploadParamsForFolder } from "@/server/files";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { z } from "zod";

export const GET = withWorkspaceRequest(async function GET(request: NextRequest) {
  try {
    void request;
    return NextResponse.json(
      { error: "Use POST to reserve an upload." },
      { status: 405, headers: { Allow: "POST" } },
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
});
const signSchema = z.union([
  z
    .object({
      projectId: z.string().min(1),
      fileName: z.string().min(1).max(255),
      mimeType: z.string().max(128).nullable(),
      sizeBytes: z.number().int().positive().optional(),
    })
    .strict(),
  z
    .object({ folder: z.literal("org-logos"), resourceType: z.literal("image").optional() })
    .strict(),
]);

export const POST = withWorkspaceRequest(async function POST(request: NextRequest) {
  try {
    const parsed = signSchema.safeParse(await readJsonBody(request));
    const { userId } =
      parsed.success && "folder" in parsed.data
        ? await requireAuth({ feature: "settings" })
        : await requireAuth({ feature: "files" });
    if (!parsed.success) throw new ApiError("Invalid upload request.", 422);
    const body = parsed.data;
    const params =
      "projectId" in body
        ? await getSignedUploadParams(
            userId,
            body.projectId,
            body.fileName,
            body.mimeType,
            body.sizeBytes,
          )
        : await getSignedUploadParamsForFolder(userId, body.folder);
    return NextResponse.json(params, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
