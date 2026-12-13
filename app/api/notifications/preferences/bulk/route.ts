import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { bulkNotificationPreferenceRequestSchema } from "@/schemas/http-requests";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { bulkUpdateNotificationPreferencesForUser } from "@/server/notifications/data";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";

// POST /api/notifications/preferences/bulk - { inAppEnabled?, emailEnabled? }
export const POST = withWorkspaceRequest(async function POST(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "notifications" });
    const body = await readJsonBody(request, bulkNotificationPreferenceRequestSchema);

    const { inAppEnabled, emailEnabled } = body as {
      inAppEnabled?: boolean;
      emailEnabled?: boolean;
    };

    if (inAppEnabled === undefined && emailEnabled === undefined) {
      throw new ApiError("At least one of inAppEnabled or emailEnabled is required.", 422);
    }

    await bulkUpdateNotificationPreferencesForUser(userId, {
      inAppEnabled,
      emailEnabled,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
