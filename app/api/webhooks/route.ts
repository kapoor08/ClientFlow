import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import {
  listWebhooksForUser,
  createWebhookForUser,
  type WebhookItem,
} from "@/server/webhooks/data";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";

function webhookResponse(webhook: WebhookItem) {
  return {
    id: webhook.id,
    name: webhook.name,
    url: webhook.url,
    events: webhook.events,
    isActive: webhook.isActive,
    lastTriggeredAt: webhook.lastTriggeredAt?.toISOString() ?? null,
    createdAt: webhook.createdAt.toISOString(),
  };
}

export const GET = withWorkspaceRequest(async function GET() {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const webhooks = await listWebhooksForUser(userId);
    return NextResponse.json(
      {
        webhooks: webhooks.map(webhookResponse),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    return apiErrorResponse(err);
  }
});

export const POST = withWorkspaceRequest(async function POST(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const body = await readJsonBody(request);
    const webhook = await createWebhookForUser(userId, body);
    return NextResponse.json(webhookResponse(webhook), {
      status: 201,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
