import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { parsePagePagination } from "@/schemas/pagination";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { listInvitationsForOrg, sendInvitationForUser } from "@/server/invitations";
import { inviteFormSchema } from "@/schemas/invitations";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";

export const GET = withWorkspaceRequest(async function GET(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "teams" });
    const { searchParams } = request.nextUrl;
    const { page, pageSize } = parsePagePagination(searchParams);

    const result = await listInvitationsForOrg(userId, { page, pageSize });
    if (!result.access) throw new ApiError("No active organization found.", 403);

    return NextResponse.json({
      invitations: result.invitations,
      pagination: result.pagination,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = withWorkspaceRequest(async function POST(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "teams" });

    const body = await readJsonBody(request);
    const parsed = inviteFormSchema.safeParse(body);
    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message ?? "Invalid request.";
      throw new ApiError(firstError, 422);
    }

    const result = await sendInvitationForUser(userId, parsed.data);
    return NextResponse.json({ invitationId: result.invitationId }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
