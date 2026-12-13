import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { apiKeyRequestSchema } from "@/schemas/http-requests";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { listApiKeysForUser, createApiKeyForUser } from "@/server/api-keys";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";

export const GET = withWorkspaceRequest(async function GET() {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const keys = await listApiKeysForUser(userId);
    if (!keys) throw new ApiError("No active organization found.", 403);
    return NextResponse.json({
      keys: keys.map((k) => ({
        ...k,
        createdAt: k.createdAt.toISOString(),
        lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
        expiresAt: k.expiresAt?.toISOString() ?? null,
        revokedAt: k.revokedAt?.toISOString() ?? null,
      })),
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
});

export const POST = withWorkspaceRequest(async function POST(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const body = await readJsonBody(request, apiKeyRequestSchema);
    const name = body?.name as string | undefined;
    const expiresInDays = body?.expiresInDays as number | undefined;

    if (!name) throw new ApiError("Key name is required.", 422);

    const result = await createApiKeyForUser(userId, name, expiresInDays);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
