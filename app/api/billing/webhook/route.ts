import { NextResponse, after } from "next/server";
import type Stripe from "stripe";
import { stripe } from "@/server/third-party/stripe";
import { receiveBillingEvent } from "@/server/billing/event-processor";
import { drainBillingEffects } from "@/server/billing/event-effects";
import { logger } from "@/server/observability/logger";
import { bumpSignal, SIGNAL_KEYS } from "@/server/status/signals";

export async function POST(req: Request) {
  const body = await req.text();
  const sig = req.headers.get("stripe-signature");
  if (!sig) return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET!);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }
  void bumpSignal(SIGNAL_KEYS.STRIPE_WEBHOOK_RECEIVED, { eventType: event.type });
  try {
    const result = await receiveBillingEvent(event);
    if (result.state === "completed" || result.state === "already_completed") {
      after(async () => {
        try {
          await drainBillingEffects(result.rowId);
        } catch {
          logger.error("billing.effects_drain.failed", null);
        }
      });
      return NextResponse.json({
        received: true,
        ...(result.state === "already_completed" ? { skipped: true } : {}),
      });
    }
    // Never acknowledge active/interrupted/failed work as handled: Stripe must retry.
    return NextResponse.json(
      {
        error:
          result.state === "legacy_review"
            ? "Event requires reconciliation"
            : "Processing is incomplete; retry later",
      },
      { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } },
    );
  } catch {
    logger.error("billing.event_processing.failed", null, {
      eventId: event.id,
      eventType: event.type,
    });
    return NextResponse.json(
      { error: "Processing unavailable" },
      { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } },
    );
  }
}
