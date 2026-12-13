import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { deleteTimeEntryForUser } from "@/server/time-entries";

type Params = { params: Promise<{ id: string }> };

export const DELETE = withWorkspaceRequest(async function DELETE(
  _req: Request,
  { params }: Params,
) {
  try {
    const { userId } = await requireAuth({ feature: "time-tracking" });
    const { id } = await params;
    await deleteTimeEntryForUser(userId, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
