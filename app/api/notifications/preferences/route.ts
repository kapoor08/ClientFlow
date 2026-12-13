import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { notificationPreferenceRequestSchema } from "@/schemas/http-requests";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import {
  getNotificationPreferencesForUser,
  updateNotificationPreferenceForUser,
} from "@/server/notifications/data";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import type { NotificationEventKey } from "@/schemas/notifications";

// GET /api/notifications/preferences
export const GET = withWorkspaceRequest(async function GET() {
  try {
    const { userId } = await requireAuth({ feature: "notifications" });
    const result = await getNotificationPreferencesForUser(userId);
    return NextResponse.json(result);
  } catch (error) {
    return apiErrorResponse(error);
  }
});

// PATCH /api/notifications/preferences - { eventKey, inAppEnabled?, emailEnabled? }
export const PATCH = withWorkspaceRequest(async function PATCH(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "notifications" });
    const body = await readJsonBody(request, notificationPreferenceRequestSchema);

    const { eventKey, inAppEnabled, emailEnabled } = body as {
      eventKey: NotificationEventKey;
      inAppEnabled?: boolean;
      emailEnabled?: boolean;
    };

    if (!eventKey) throw new ApiError("eventKey is required.", 422);

    await updateNotificationPreferenceForUser(userId, eventKey, {
      inAppEnabled,
      emailEnabled,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
