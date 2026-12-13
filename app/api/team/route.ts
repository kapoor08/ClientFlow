import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextResponse } from "next/server";
import { listTeamMembersForUser } from "@/server/team";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";

export const GET = withWorkspaceRequest(async function GET() {
  try {
    const { userId } = await requireAuth({ feature: "teams" });
    const result = await listTeamMembersForUser(userId);

    if (!result.access) {
      throw new ApiError("No active organization found.", 403);
    }

    return NextResponse.json({
      access: {
        canManage: result.access.canManage,
        roleKey: result.access.roleKey,
        currentUserId: result.access.userId,
      },
      members: result.members.map((m) => ({
        ...m,
        joinedAt: m.joinedAt?.toISOString() ?? null,
      })),
      assignableRoles: result.assignableRoles,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
