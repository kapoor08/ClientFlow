import { dbForTenant } from "@/server/db/tenant-db";
import { reportDiagnostic } from "@/server/observability/diagnostics";
import "server-only";

import { randomBytes } from "crypto";
import { and, desc, eq } from "drizzle-orm";
import { outboundWebhooks } from "@/db/schema";
import { getWebhookAdminContext } from "./access";
import { WebhookNotFoundError } from "./errors";
import { writeAuditLog } from "@/server/security/audit";
import { resolvePublicHttpsUrl } from "@/server/security/outbound-http";
import { createWebhookSchema, updateWebhookSchema } from "@/schemas/webhooks";

export type WebhookItem = {
  id: string;
  name: string;
  url: string;
  events: string[];
  isActive: boolean;
  lastTriggeredAt: Date | null;
  createdAt: Date;
};

export { WEBHOOK_EVENTS, type WebhookEvent } from "@/schemas/webhooks";

function generateSecret(): string {
  return `wh_${randomBytes(32).toString("hex")}`;
}

const webhookMetadata = {
  id: outboundWebhooks.id,
  name: outboundWebhooks.name,
  url: outboundWebhooks.url,
  events: outboundWebhooks.events,
  isActive: outboundWebhooks.isActive,
  lastTriggeredAt: outboundWebhooks.lastTriggeredAt,
  createdAt: outboundWebhooks.createdAt,
};

export async function listWebhooksForUser(userId: string): Promise<WebhookItem[]> {
  const ctx = await getWebhookAdminContext(userId);

  const rows = await dbForTenant(ctx.organizationId)
    .select(webhookMetadata)
    .from(outboundWebhooks)
    .where(eq(outboundWebhooks.organizationId, ctx.organizationId))
    .orderBy(desc(outboundWebhooks.createdAt));

  return rows.map((r) => ({ ...r, events: (r.events as string[]) ?? [] }));
}

export async function createWebhookForUser(userId: string, input: unknown): Promise<WebhookItem> {
  const ctx = await getWebhookAdminContext(userId);

  const data = createWebhookSchema.parse(input);
  const id = crypto.randomUUID();
  const target = await resolvePublicHttpsUrl(data.url);
  const secret = generateSecret();

  const [row] = await dbForTenant(ctx.organizationId)
    .insert(outboundWebhooks)
    .values({
      id,
      organizationId: ctx.organizationId,
      name: data.name,
      url: target.url.href,
      secret,
      events: data.events,
      createdByUserId: userId,
    })
    .returning(webhookMetadata)
    .catch(() => {
      throw new Error("Failed to create webhook.");
    });

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "webhook.created",
    entityType: "webhook",
    entityId: id,
    metadata: { name: row.name, url: row.url, events: data.events },
  }).catch((error: unknown) =>
    reportDiagnostic("error", "application.server.webhooks.data", error),
  );

  return { ...row, events: (row.events as string[]) ?? [] };
}

export async function updateWebhookForUser(
  userId: string,
  webhookId: string,
  input: unknown,
): Promise<void> {
  const ctx = await getWebhookAdminContext(userId);
  const data = updateWebhookSchema.parse(input);
  const target = data.url !== undefined ? await resolvePublicHttpsUrl(data.url) : undefined;
  const changes = {
    ...(data.name !== undefined && { name: data.name }),
    ...(target !== undefined && { url: target.url.href }),
    ...(data.events !== undefined && { events: data.events }),
    ...(data.isActive !== undefined && { isActive: data.isActive }),
  };

  const [existing] = await dbForTenant(ctx.organizationId)
    .update(outboundWebhooks)
    .set({ ...changes, updatedAt: new Date() })
    .where(
      and(
        eq(outboundWebhooks.id, webhookId),
        eq(outboundWebhooks.organizationId, ctx.organizationId),
      ),
    )
    .returning({ name: outboundWebhooks.name });
  if (!existing) throw new WebhookNotFoundError();

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "webhook.updated",
    entityType: "webhook",
    entityId: webhookId,
    metadata: { name: existing.name, changes: Object.keys(changes) },
  }).catch((error: unknown) =>
    reportDiagnostic("error", "application.server.webhooks.data", error),
  );
}

export async function deleteWebhookForUser(userId: string, webhookId: string): Promise<void> {
  const ctx = await getWebhookAdminContext(userId);
  const [existing] = await dbForTenant(ctx.organizationId)
    .delete(outboundWebhooks)
    .where(
      and(
        eq(outboundWebhooks.id, webhookId),
        eq(outboundWebhooks.organizationId, ctx.organizationId),
      ),
    )
    .returning({ name: outboundWebhooks.name, url: outboundWebhooks.url });
  if (!existing) throw new WebhookNotFoundError();

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "webhook.deleted",
    entityType: "webhook",
    entityId: webhookId,
    metadata: { name: existing.name, url: existing.url },
  }).catch((error: unknown) =>
    reportDiagnostic("error", "application.server.webhooks.data", error),
  );
}

export async function revealWebhookSecretForUser(
  userId: string,
  webhookId: string,
): Promise<{ secret: string }> {
  const ctx = await getWebhookAdminContext(userId);
  try {
    const [hook] = await dbForTenant(ctx.organizationId)
      .select({ secret: outboundWebhooks.secret })
      .from(outboundWebhooks)
      .where(
        and(
          eq(outboundWebhooks.id, webhookId),
          eq(outboundWebhooks.organizationId, ctx.organizationId),
        ),
      )
      .limit(1);
    if (!hook) throw new WebhookNotFoundError();
    await writeAuditLog({
      organizationId: ctx.organizationId,
      actorUserId: userId,
      action: "webhook.secret_revealed",
      entityType: "webhook",
      entityId: webhookId,
    });
    return { secret: hook.secret };
  } catch (error) {
    if (error instanceof WebhookNotFoundError) throw error;
    throw new Error("Failed to reveal webhook signing secret.");
  }
}
