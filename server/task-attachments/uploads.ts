import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { taskAttachmentUploadIntents as intents, taskAttachments } from "@/db/schema";
import { cloudinary } from "@/server/third-party/cloudinary";
import {
  assertTaskAssetScope,
  isResourceType,
  verifiedAssetMetadata,
} from "@/server/files/asset-verification";
import {
  UploadIntentError,
  UploadVerificationError,
  UnverifiedFileAssetError,
} from "@/server/files/errors";
import { declaredUploadPolicy } from "@/server/files/content-policy";
import { PROJECT_UPLOAD_MAX_BYTES } from "@/config/upload-policy";
import { uploadRatelimit } from "@/server/rate-limit";
import { ApiError } from "@/server/api/helpers";
import { verifyTaskAttachmentAccess } from "./access";
import {
  taskAttachmentUploadSchema,
  type TaskAttachmentUploadInput,
} from "@/schemas/task-attachments";

export async function reserveTaskUpload(
  userId: string,
  taskId: string,
  input: TaskAttachmentUploadInput,
) {
  const access = await verifyTaskAttachmentAccess(userId, taskId, "edit");
  if (!access) throw new UploadIntentError();
  input = taskAttachmentUploadSchema.parse(input);
  const policy = declaredUploadPolicy(input.fileName, input.mimeType, input.sizeBytes);
  const rate = await uploadRatelimit.limit(`task-reservation:${access.organizationId}:${userId}`);
  if (!rate.success)
    throw new ApiError("Too many uploads. Try again later.", 429, "UPLOAD_RATE_LIMITED");
  const id = crypto.randomUUID();
  const extension = input.fileName.match(/\.[a-zA-Z0-9]{1,16}$/)?.[0] ?? ".bin";
  const key = `clientflow/${access.organizationId}/tasks/${taskId}/${id}${policy.resourceType === "raw" ? extension : ""}`;
  assertTaskAssetScope(access.organizationId, taskId, id, key, policy.resourceType);
  const tenantDb = dbForTenant(access.organizationId);
  const [intent] = await tenantDb
    .insert(intents)
    .values({
      id,
      organizationId: access.organizationId,
      taskId,
      userId,
      storageKey: key,
      resourceType: policy.resourceType,
      expiresAt: sql`(clock_timestamp() at time zone 'UTC')+interval '15 minutes'`,
      cleanupAfter: sql`(clock_timestamp() at time zone 'UTC')+interval '15 minutes'`,
    })
    .returning({ expiresAt: intents.expiresAt });
  return {
    taskId,
    uploadIntentId: id,
    publicId: key,
    resourceType: policy.resourceType,
    uploadUrl: `/api/tasks/${encodeURIComponent(taskId)}/attachments/content`,
    expiresAt: intent.expiresAt.toISOString(),
    maxBytes: PROJECT_UPLOAD_MAX_BYTES,
  };
}

export async function pendingTaskUpload(userId: string, taskId: string, id: string) {
  const access = await verifyTaskAttachmentAccess(userId, taskId, "edit");
  if (!access) throw new UploadIntentError();
  const tenantDb = dbForTenant(access.organizationId);
  const [intent] = await tenantDb
    .select()
    .from(intents)
    .where(
      and(
        eq(intents.id, id),
        eq(intents.organizationId, access.organizationId),
        eq(intents.taskId, taskId),
        eq(intents.userId, userId),
        eq(intents.state, "pending"),
        sql`${intents.expiresAt}>clock_timestamp() at time zone 'UTC'`,
      ),
    )
    .limit(1);
  if (!intent || !isResourceType(intent.resourceType)) throw new UploadIntentError();
  assertTaskAssetScope(intent.organizationId, taskId, id, intent.storageKey, intent.resourceType);
  return intent;
}

export async function verifiedTaskUpload(userId: string, taskId: string, id: string) {
  const access = await verifyTaskAttachmentAccess(userId, taskId, "edit");
  if (!access) throw new UploadIntentError();
  const tenantDb = dbForTenant(access.organizationId);
  const [intent] = await tenantDb
    .select()
    .from(intents)
    .where(
      and(
        eq(intents.id, id),
        eq(intents.organizationId, access.organizationId),
        eq(intents.taskId, taskId),
        eq(intents.userId, userId),
      ),
    )
    .limit(1);
  if (!intent) throw new UploadIntentError();
  assertTaskAssetScope(intent.organizationId, taskId, id, intent.storageKey, intent.resourceType);
  const [existing] = await tenantDb
    .select({ id: taskAttachments.id })
    .from(taskAttachments)
    .where(
      and(
        eq(taskAttachments.uploadIntentId, id),
        eq(taskAttachments.organizationId, intent.organizationId),
        eq(taskAttachments.taskId, taskId),
        eq(taskAttachments.uploadedByUserId, userId),
        eq(taskAttachments.storageKey, intent.storageKey),
        eq(taskAttachments.resourceType, intent.resourceType),
      ),
    )
    .limit(1);
  if (existing && intent.state === "committed") return { existingId: existing.id, intent };
  if (intent.state !== "pending" || !intent.contentVerifiedAt) throw new UploadIntentError();
  await pendingTaskUpload(userId, taskId, id);
  try {
    const resource = await cloudinary.api.resource(intent.storageKey, {
      resource_type: intent.resourceType,
      type: "upload",
      timeout: 30000,
    });
    const asset = verifiedAssetMetadata(
      resource,
      intent.storageKey,
      intent.resourceType,
      process.env.CLOUDINARY_CLOUD_NAME ?? "",
    );
    if (
      asset.sizeBytes > PROJECT_UPLOAD_MAX_BYTES ||
      asset.storageUrl !== intent.verifiedUrl ||
      asset.mimeType !== intent.verifiedMime ||
      asset.sizeBytes !== intent.verifiedBytes
    )
      throw new UploadVerificationError();
    return { asset, intent };
  } catch (error) {
    if ((error as { http_code?: number })?.http_code === 404) throw new UploadIntentError();
    throw new UploadVerificationError();
  }
}

export async function verifiedTaskAttachmentTarget(row: {
  organizationId: string;
  taskId: string;
  uploadedByUserId: string | null;
  storageProvider: string;
  storageKey: string;
  resourceType: string | null;
  uploadIntentId: string | null;
}) {
  if (
    row.storageProvider !== "cloudinary" ||
    !row.uploadIntentId ||
    !row.uploadedByUserId ||
    !isResourceType(row.resourceType)
  )
    throw new UnverifiedFileAssetError();
  try {
    assertTaskAssetScope(
      row.organizationId,
      row.taskId,
      row.uploadIntentId,
      row.storageKey,
      row.resourceType,
    );
  } catch {
    throw new UnverifiedFileAssetError();
  }
  const tenantDb = dbForTenant(row.organizationId);
  const [receipt] = await tenantDb
    .select({ id: intents.id })
    .from(intents)
    .where(
      and(
        eq(intents.id, row.uploadIntentId),
        eq(intents.organizationId, row.organizationId),
        eq(intents.taskId, row.taskId),
        eq(intents.userId, row.uploadedByUserId),
        eq(intents.storageKey, row.storageKey),
        eq(intents.resourceType, row.resourceType),
        eq(intents.state, "committed"),
      ),
    )
    .limit(1);
  if (!receipt) throw new UnverifiedFileAssetError();
  return { storageKey: row.storageKey, resourceType: row.resourceType };
}

export async function cancelTaskUpload(userId: string, taskId: string, id: string) {
  const access = await verifyTaskAttachmentAccess(userId, taskId, "edit");
  if (!access) throw new UploadIntentError();
  const tenantDb = dbForTenant(access.organizationId);
  await tenantDb
    .update(intents)
    .set({ state: "cleanup", cleanupAfter: sql`clock_timestamp() at time zone 'UTC'` })
    .where(
      and(
        eq(intents.id, id),
        eq(intents.organizationId, access.organizationId),
        eq(intents.taskId, taskId),
        eq(intents.userId, userId),
        eq(intents.state, "pending"),
      ),
    );
}

export async function cleanupTaskUploads(limit = 10) {
  const token = crypto.randomUUID();
  const maximum = Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 50) : 10;
  const deadline = Date.now() + 150000;
  const claimed = await db.execute(sql`with candidates as (
    select i.id from ${intents} i where ((i.state='pending' and i.expires_at<=clock_timestamp() at time zone 'UTC')
      or (i.state in ('cleanup','deleting') and i.cleanup_after<=clock_timestamp() at time zone 'UTC'))
      and not exists(select 1 from ${taskAttachments} a where a.upload_intent_id=i.id or a.storage_key=i.storage_key)
    order by i.cleanup_after,i.id limit ${maximum} for update of i skip locked
  ) update ${intents} i set state=case when i.state='deleting' then 'deleting' else 'cleanup' end,
    cleanup_token=${token},cleanup_after=(clock_timestamp() at time zone 'UTC')+interval '5 minutes'
    from candidates c where i.id=c.id returning i.*,
      i.expires_at+interval '24 hours'<=clock_timestamp() at time zone 'UTC' as final_pass`);
  const rows = claimed.rows as {
    id: string;
    organization_id: string;
    task_id: string;
    storage_key: string;
    resource_type: string;
    state: string;
    final_pass: boolean;
  }[];
  for (let offset = 0; offset < rows.length && Date.now() < deadline; offset += 5) {
    const results = await Promise.allSettled(
      rows.slice(offset, offset + 5).map(async (row) => {
        try {
          if (!isResourceType(row.resource_type)) throw new UploadIntentError();
          assertTaskAssetScope(
            row.organization_id,
            row.task_id,
            row.id,
            row.storage_key,
            row.resource_type,
          );
          const options = {
            resource_type: row.resource_type,
            type: "upload" as const,
            invalidate: true,
            timeout: 30000,
          };
          const result = await cloudinary.uploader.destroy(row.storage_key, options);
          if (!["ok", "not found"].includes(result.result)) throw new UploadVerificationError();
          await db
            .update(intents)
            .set({
              state: row.final_pass ? "cleaned" : row.state,
              cleanupToken: null,
              lastError: null,
              cleanupAfter: sql`(clock_timestamp() at time zone 'UTC')+interval '30 minutes'`,
            })
            .where(and(eq(intents.id, row.id), eq(intents.cleanupToken, token)));
        } catch {
          await db
            .update(intents)
            .set({
              cleanupToken: null,
              lastError: "Provider cleanup requires retry.",
              cleanupAfter: sql`(clock_timestamp() at time zone 'UTC')+interval '30 minutes'`,
            })
            .where(and(eq(intents.id, row.id), eq(intents.cleanupToken, token)));
        }
      }),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  }
  return { examined: rows.length };
}
