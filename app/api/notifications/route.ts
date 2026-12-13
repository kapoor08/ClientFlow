import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextResponse } from "next/server";
import {
  listNotificationsForUser,
  markAllNotificationsReadForUser,
  deleteAllNotificationsForUser,
} from "@/server/notifications/data";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";

// GET /api/notifications - list with unread count
export const GET = withWorkspaceRequest(async function GET() {
  try {
    const { userId } = await requireAuth({ feature: "notifications" });
    const result = await listNotificationsForUser(userId, { limit: 50 });
    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
});

// POST /api/notifications/mark-all-read via action param
export const POST = withWorkspaceRequest(async function POST() {
  try {
    const { userId } = await requireAuth({ feature: "notifications" });
    await markAllNotificationsReadForUser(userId);
    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

// DELETE /api/notifications - delete all notifications for the user
export const DELETE = withWorkspaceRequest(async function DELETE() {
  try {
    const { userId } = await requireAuth({ feature: "notifications" });
    await deleteAllNotificationsForUser(userId);
    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
