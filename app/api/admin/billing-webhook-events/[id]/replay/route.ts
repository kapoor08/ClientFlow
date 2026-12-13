import { apiErrorResponse } from "@/server/api/helpers";
import { NextRequest, NextResponse, after } from "next/server";
import { guardAdmin } from "@/server/auth/admin-guard";
import { replayBillingWebhookEvent } from "@/server/admin/billing-webhook-events";
import { drainBillingEffects } from "@/server/billing/event-effects";
import { logger } from "@/server/observability/logger";

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await guardAdmin();
    if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { id } = await params;
    const result = await replayBillingWebhookEvent(id, admin.user.id);
    if (!result.replayed) {
      return NextResponse.json(
        { error: result.reason ?? "replay_failed" },
        {
          status:
            result.reason === "not_found"
              ? 404
              : ["already_processed", "active", "legacy_review"].includes(result.reason ?? "")
                ? 409
                : 503,
        },
      );
    }
    after(async () => {
      try {
        await drainBillingEffects(id);
      } catch {
        logger.error("billing.effects_drain.failed", null);
      }
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
