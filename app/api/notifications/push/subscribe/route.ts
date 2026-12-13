import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { pushSubscriptionRequestSchema, pushEndpointRequestSchema } from "@/schemas/http-requests";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import {
  savePushSubscriptionForUser,
  deletePushSubscriptionForUser,
} from "@/server/notifications/data";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";

// POST - save a push subscription
export const POST = withWorkspaceRequest(async function POST(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "notifications" });
    const body = await readJsonBody(request, pushSubscriptionRequestSchema);

    const { endpoint, p256dh, auth } = body as {
      endpoint?: string;
      p256dh?: string;
      auth?: string;
    };

    if (!endpoint || !p256dh || !auth) {
      throw new ApiError("endpoint, p256dh, and auth are required.", 422);
    }

    await savePushSubscriptionForUser(userId, { endpoint, p256dh, auth });
    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

// DELETE - remove a push subscription
export const DELETE = withWorkspaceRequest(async function DELETE(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "notifications" });
    const body = await readJsonBody(request, pushEndpointRequestSchema);

    if (!body?.endpoint) throw new ApiError("endpoint is required.", 422);

    await deletePushSubscriptionForUser(userId, body.endpoint);
    return NextResponse.json({ success: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
