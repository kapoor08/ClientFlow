import "server-only";
import { createHmac } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  organizations,
  organizationMemberships,
  notificationPreferences,
  outboundWebhooks,
  outboundWebhookDeliveries,
  orgIntegrations,
  pushSubscriptions,
} from "@/db/schema";
import { user } from "@/db/auth-schema";
import { safeOutboundRequest, UnsafeOutboundUrlError } from "@/server/security/outbound-http";
import { sendEmailNow } from "@/server/email/send";
import { sendPushToSubscription } from "@/server/email/push";
import { postToIncomingWebhook } from "@/server/integrations/slack/client";
import { emitNotificationEvent } from "@/server/notifications/stream";
import type { DomainDelivery } from "./worker";

export class PermanentDeliveryError extends Error {}
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
export async function dispatchDomainDelivery(
  job: DomainDelivery,
): Promise<"delivered" | "skipped"> {
  const p = job.payload;
  if (!p || p.schemaVersion !== 1 || typeof p.name !== "string")
    throw new PermanentDeliveryError("Invalid event schema.");
  const [org] = await db
    .select({ status: organizations.status })
    .from(organizations)
    .where(eq(organizations.id, job.organizationId))
    .limit(1);
  if (!org || org.status !== "active") return "skipped";
  if (job.kind === "notification") {
    const result = await db.execute(
      sql`select clientflow_complete_domain_notification(${job.id},${job.claimToken}) as outcome`,
    );
    const outcome = result.rows[0]?.outcome;
    if (outcome === "delivered") emitNotificationEvent([job.destinationId]);
    if (outcome === "stale") throw new Error("Lease expired.");
    return outcome === "delivered" ? "delivered" : "skipped";
  }
  if (job.kind === "webhook") {
    const [hook] = await db
      .select()
      .from(outboundWebhooks)
      .where(
        and(
          eq(outboundWebhooks.id, job.destinationId),
          eq(outboundWebhooks.organizationId, job.organizationId),
        ),
      )
      .limit(1);
    if (!hook?.isActive || !hook.events.includes(job.eventType)) return "skipped";
    const { schemaVersion, notificationKey, notificationTitle, actionUrl, ...snapshot } = p;
    void schemaVersion;
    void notificationKey;
    void notificationTitle;
    void actionUrl;
    const data = {
      ...snapshot,
      [`${job.entityType}Id`]: job.entityId,
      ...(job.entityType === "task" ? { title: p.name } : {}),
    };
    const body = JSON.stringify({
      id: job.eventId,
      deliveryId: job.id,
      event: job.eventType,
      data,
      timestamp: job.occurredAt,
      version: job.version,
    });
    let status: number;
    try {
      const response = await safeOutboundRequest(hook.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-ClientFlow-Event": job.eventType,
          "X-ClientFlow-Delivery": job.id,
          "X-ClientFlow-Signature": `sha256=${createHmac("sha256", hook.secret).update(body).digest("hex")}`,
        },
        body,
        timeoutMs: 10000,
        discardBody: true,
      });
      status = response.status;
    } catch (error) {
      if (error instanceof UnsafeOutboundUrlError)
        throw new PermanentDeliveryError("Destination blocked.");
      throw error;
    }
    const delivered = status >= 200 && status < 300;
    const permanent = status >= 400 && status < 500 && status !== 408 && status !== 429;
    const deliveryStatus = delivered ? "delivered" : permanent ? "permanent_fail" : "exhausted";
    await db
      .insert(outboundWebhookDeliveries)
      .values({
        id: job.id,
        organizationId: job.organizationId,
        webhookId: hook.id,
        event: job.eventType,
        payload: JSON.parse(body),
        status: deliveryStatus,
        attempts: job.attempts,
        responseStatus: status,
        error: delivered ? null : `HTTP ${status}`,
        deliveredAt: delivered ? new Date() : null,
      })
      .onConflictDoUpdate({
        target: outboundWebhookDeliveries.id,
        set: {
          status: deliveryStatus,
          attempts: job.attempts,
          responseStatus: status,
          error: delivered ? null : `HTTP ${status}`,
          deliveredAt: delivered ? new Date() : null,
        },
      });
    if (!delivered) {
      if (status >= 400 && status < 500 && status !== 408 && status !== 429)
        throw new PermanentDeliveryError("Destination rejected delivery.");
      throw new Error("Retry delivery.");
    }
    return "delivered";
  }
  if (job.kind === "slack") {
    const [integration] = await db
      .select()
      .from(orgIntegrations)
      .where(
        and(
          eq(orgIntegrations.id, job.destinationId),
          eq(orgIntegrations.organizationId, job.organizationId),
          eq(orgIntegrations.provider, "slack"),
        ),
      )
      .limit(1);
    if (!integration?.enabled || typeof integration.config?.webhookUrl !== "string")
      return "skipped";
    const result = await postToIncomingWebhook({
      webhookUrl: integration.config.webhookUrl,
      payload: {
        text: `${escape(job.eventType.replaceAll(".", " ").replaceAll("_", " "))}: ${escape(p.name as string)}`,
      },
    });
    if (!result.ok) throw new Error("Slack delivery failed.");
    return "delivered";
  }
  if (job.kind === "analytics") {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key) return "skipped";
    const host = process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com";
    const response = await fetch(`${host}/i/v0/e/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(2000),
      body: JSON.stringify({
        api_key: key,
        event: "first_project_created",
        distinct_id: `org:${job.organizationId}`,
        properties: {
          $insert_id: job.id,
          organizationId: job.organizationId,
          projectId: job.entityId,
        },
        timestamp: job.occurredAt,
      }),
    });
    if (!response.ok) throw new Error("Analytics delivery failed.");
    return "delivered";
  }
  let recipientId = job.destinationId;
  let subscription: typeof pushSubscriptions.$inferSelect | undefined;
  if (job.kind === "push") {
    [subscription] = await db
      .select()
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.id, job.destinationId),
          eq(pushSubscriptions.organizationId, job.organizationId),
        ),
      )
      .limit(1);
    if (!subscription) return "skipped";
    recipientId = subscription.userId;
  }
  const [recipient] = await db
    .select({ email: user.email, isSuspended: user.isSuspended, deletedAt: user.deletedAt })
    .from(user)
    .innerJoin(
      organizationMemberships,
      and(
        eq(organizationMemberships.userId, user.id),
        eq(organizationMemberships.organizationId, job.organizationId),
        eq(organizationMemberships.status, "active"),
      ),
    )
    .where(eq(user.id, recipientId))
    .limit(1);
  if (!recipient || recipient.isSuspended || recipient.deletedAt) return "skipped";
  if (job.entityType === "file") {
    const file =
      await db.execute(sql`select 1 from project_files f join projects project on project.id=f.project_id
      where f.id=${job.entityId} and f.organization_id=${job.organizationId}
      and project.organization_id=${job.organizationId} and project.deleted_at is null`);
    if (!file.rows.length) return "skipped";
  }
  if (job.entityType === "task") {
    const task =
      await db.execute(sql`select 1 from tasks t join projects project on project.id=t.project_id
      where t.id=${job.entityId} and t.organization_id=${job.organizationId} and t.deleted_at is null
      and project.organization_id=${job.organizationId} and project.deleted_at is null
      and (${job.eventType}='task.mentioned' or exists(select 1 from task_assignees a where a.task_id=t.id and a.user_id=${recipientId}))`);
    if (!task.rows.length) return "skipped";
  }
  if (
    typeof p.notificationTitle !== "string" ||
    typeof p.notificationKey !== "string" ||
    typeof p.actionUrl !== "string"
  )
    throw new PermanentDeliveryError("Invalid notification schema.");
  if (job.kind === "push") {
    if (!process.env.VAPID_PRIVATE_KEY || !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY)
      return "skipped";
    await sendPushToSubscription(subscription!, {
      title: p.notificationTitle,
      body: String(p.snippet ?? p.name),
      url: p.actionUrl,
    });
    return "delivered";
  }
  if (job.kind !== "email") throw new PermanentDeliveryError("Unsupported delivery kind.");
  const [preference] = await db
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.organizationId, job.organizationId),
        eq(notificationPreferences.userId, recipientId),
        eq(notificationPreferences.eventKey, p.notificationKey),
      ),
    )
    .limit(1);
  if (preference?.emailEnabled === false) return "skipped";
  const actionUrl = new URL(
    p.actionUrl,
    process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  ).toString();
  const sent = await sendEmailNow({
    to: recipient.email,
    subject: p.notificationTitle,
    html: `<p>${escape(p.notificationTitle)}</p><p>${escape(String(p.snippet ?? p.name))}</p><p><a href="${escape(actionUrl)}">View in ClientFlow</a></p>`,
    text: `${p.notificationTitle}\n${p.snippet ?? p.name}\n${actionUrl}`,
    idempotencyKey: job.id,
    tags: [
      {
        name: "module",
        value:
          job.entityType === "task"
            ? "tasks"
            : job.entityType === "file"
              ? "files"
              : "notifications",
      },
    ],
  });
  return sent?.delivered ? "delivered" : "skipped";
}
