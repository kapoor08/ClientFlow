import { dbForTenant } from "@/server/db/tenant-db";
import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "crypto";
import { and, eq } from "drizzle-orm";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { getWebhookAdminContext } from "@/server/webhooks/access";
import { WebhookNotFoundError } from "@/server/webhooks/errors";
import { outboundWebhooks } from "@/db/schema";
import { safeOutboundRequest, UnsafeOutboundUrlError } from "@/server/security/outbound-http";

type Params = { params: Promise<{ webhookId: string }> };

/**
 * POST /api/webhooks/[webhookId]/test
 *
 * Sends a signed test ping to the webhook URL and returns
 * the HTTP status code received from the destination server.
 */
export const POST = withWorkspaceRequest(async function POST(
  _req: NextRequest,
  { params }: Params,
) {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const { webhookId } = await params;

    const ctx = await getWebhookAdminContext(userId);

    const [hook] = await dbForTenant(ctx.organizationId)
      .select({ url: outboundWebhooks.url, secret: outboundWebhooks.secret })
      .from(outboundWebhooks)
      .where(
        and(
          eq(outboundWebhooks.id, webhookId),
          eq(outboundWebhooks.organizationId, ctx.organizationId),
        ),
      )
      .limit(1);

    if (!hook) throw new WebhookNotFoundError();

    const body = JSON.stringify({
      event: "ping",
      data: { message: "This is a test event from ClientFlow." },
      timestamp: new Date().toISOString(),
    });

    const sig = createHmac("sha256", hook.secret).update(body).digest("hex");

    let statusCode: number;
    let deliveryError: string | null = null;

    try {
      const res = await safeOutboundRequest(hook.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-ClientFlow-Signature": `sha256=${sig}`,
          "X-ClientFlow-Event": "ping",
        },
        body,
        timeoutMs: 10_000,
        discardBody: true,
      });
      statusCode = res.status;
    } catch (err) {
      if (err instanceof UnsafeOutboundUrlError) throw err;
      deliveryError = "Outbound HTTPS request failed.";
      statusCode = 0;
    }

    const success = statusCode >= 200 && statusCode < 300;
    return NextResponse.json({ success, statusCode, error: deliveryError });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
