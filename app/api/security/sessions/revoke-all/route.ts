import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextResponse } from "next/server";
import { revokeAllOtherSessionsForCurrentUser } from "@/server/security/data";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";

export const POST = withWorkspaceRequest(async function POST() {
  try {
    await requireAuth({ action: "session-controls" });
    const count = await revokeAllOtherSessionsForCurrentUser();
    return NextResponse.json({ revoked: count });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
