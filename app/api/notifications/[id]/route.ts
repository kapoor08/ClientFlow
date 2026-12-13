import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import {
  markNotificationReadForUser,
  deleteNotificationForUser,
} from "@/server/notifications/data";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";

type Params = { params: Promise<{ id: string }> };

// PATCH /api/notifications/[id] - { isRead: boolean }
export const PATCH = withWorkspaceRequest(async function PATCH(
  request: NextRequest,
  { params }: Params,
) {
  try {
    const { userId } = await requireAuth({ feature: "notifications" });
    const { id } = await params;
    const body = await readJsonBody(request);

    if (typeof body.isRead !== "boolean") {
      throw new ApiError("isRead must be a boolean.", 422);
    }

    await markNotificationReadForUser(userId, id, body.isRead);
    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

// DELETE /api/notifications/[id] - delete a single notification
export const DELETE = withWorkspaceRequest(async function DELETE(
  _request: NextRequest,
  { params }: Params,
) {
  try {
    const { userId } = await requireAuth({ feature: "notifications" });
    const { id } = await params;
    await deleteNotificationForUser(userId, id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
