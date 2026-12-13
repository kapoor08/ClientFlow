import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { updateWebhookForUser, deleteWebhookForUser } from "@/server/webhooks/data";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";

type Params = { params: Promise<{ webhookId: string }> };

export const PATCH = withWorkspaceRequest(async function PATCH(
  request: NextRequest,
  { params }: Params,
) {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const { webhookId } = await params;
    const body = await readJsonBody(request);
    await updateWebhookForUser(userId, webhookId, body);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
});

export const DELETE = withWorkspaceRequest(async function DELETE(
  _req: NextRequest,
  { params }: Params,
) {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const { webhookId } = await params;
    await deleteWebhookForUser(userId, webhookId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
