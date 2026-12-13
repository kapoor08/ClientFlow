import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { resendInvitationForUser, revokeInvitationForUser } from "@/server/invitations";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";

type Params = { params: Promise<{ id: string }> };

// PATCH /api/invitations/[id] - action-based: body { action: "revoke" | "resend" }
export const PATCH = withWorkspaceRequest(async function PATCH(
  request: NextRequest,
  { params }: Params,
) {
  try {
    const { userId } = await requireAuth({ feature: "teams" });
    const { id } = await params;

    const body = await readJsonBody(request);
    const action = body?.action as string | undefined;

    if (action === "revoke") {
      await revokeInvitationForUser(userId, id);
      return NextResponse.json({ success: true });
    }

    if (action === "resend") {
      await resendInvitationForUser(userId, id);
      return NextResponse.json({ success: true });
    }

    throw new ApiError("Invalid action. Expected 'revoke' or 'resend'.", 422);
  } catch (error) {
    return apiErrorResponse(error);
  }
});
