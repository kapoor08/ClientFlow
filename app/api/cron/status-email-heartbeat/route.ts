import { NextResponse } from "next/server";
import { assertCronAuth, runCron } from "@/server/cron/guard";
import { sendGenericNotification } from "@/server/email/send";
import { logger } from "@/server/observability/logger";

/**
 * Scheduled heartbeat email. Configure cadence below the signal freshness limit.
 *
 * The email-delivery status component is signal-based: it reads
 * `status_service_signals.email_send_success.lastObservedAt` and considers
 * the signal stale after its configured threshold. On a low-traffic
 * day there may simply be no real customer email to keep the signal fresh,
 * which would surface as a false-positive degraded state.
 *
 * This cron submits one minimal email to a designated address. The
 * existing instrumentation inside `sendEmailNow` bumps the
 * `email_send_success` signal on success, so the prober sees fresh data
 * regardless of organic email volume.
 *
 * No-op when `STATUS_HEARTBEAT_EMAIL` isn't set - the deployment hasn't
 * opted into heartbeating.
 */
export async function POST(request: Request) {
  const denied = assertCronAuth(request);
  if (denied) return denied;

  const recipient = process.env.STATUS_HEARTBEAT_EMAIL;
  if (!recipient) {
    logger.info("status.heartbeat.skipped_no_recipient");
    return NextResponse.json({ ok: true, skipped: "no_recipient" });
  }

  return runCron("status-email-heartbeat", async () => {
    const result = await sendGenericNotification(recipient, {
      recipient_name: "Status heartbeat",
      title: "ClientFlow Status email heartbeat",
      body: `Scheduled heartbeat to check email provider acceptance. Requested at ${new Date().toISOString()}.`,
    });
    if (result.delivered) return { sent: 1, queued: 0, delivery: "provider_accepted" };
    if (result.reason === "queued") return { sent: 0, queued: 1, delivery: "queued" };
    // A suppressed, opted-out or unconfigured recipient cannot establish health.
    // Keep provider details and recipient identities out of scheduler responses.
    throw new Error(
      "Heartbeat email was not accepted; review recipient policy and provider configuration.",
    );
  });
}
