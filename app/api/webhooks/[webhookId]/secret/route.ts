import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { revealWebhookSecretForUser } from "@/server/webhooks/data";

export const POST = withWorkspaceRequest(async function POST(
  _request: Request,
  { params }: { params: Promise<{ webhookId: string }> },
) {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const { webhookId } = await params;
    return NextResponse.json(await revealWebhookSecretForUser(userId, webhookId), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    const response = apiErrorResponse(error);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
});
