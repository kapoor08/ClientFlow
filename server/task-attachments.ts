import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { taskAttachments } from "@/db/schema";
import { user } from "@/db/auth-schema";

import { DomainError } from "@/server/domain-errors";
import { commitTenantMutation } from "@/server/outbox/commit";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { verifyTaskAttachmentAccess as verifyTaskAccess } from "@/server/task-attachments/access";
import {
  reserveTaskUpload,
  verifiedTaskUpload,
  verifiedTaskAttachmentTarget,
} from "@/server/task-attachments/uploads";
import {
  finalizeTaskAttachmentSchema,
  type TaskAttachmentUploadInput,
} from "@/schemas/task-attachments";
import { UploadIntentError } from "@/server/files/errors";
import type { z } from "zod";
export type TaskAttachmentItem = {
  id: string;
  storageKey: string;
  storageUrl: string | null;
  fileName: string;
  mimeType: string | null;
  sizeBytes: number | null;
  uploaderName: string | null;
  createdAt: Date;
};

export type SaveAttachmentInput = z.infer<typeof finalizeTaskAttachmentSchema>;
export async function listTaskAttachments(
  userId: string,
  taskId: string,
): Promise<TaskAttachmentItem[] | null> {
  const access = await verifyTaskAccess(userId, taskId, "read");
  if (!access) return null;

  const tenantDb = dbForTenant(access.organizationId);
  const rows = await tenantDb
    .select({
      id: taskAttachments.id,
      storageKey: taskAttachments.storageKey,
      storageUrl: taskAttachments.storageUrl,
      fileName: taskAttachments.fileName,
      mimeType: taskAttachments.mimeType,
      sizeBytes: taskAttachments.sizeBytes,
      uploaderName: user.name,
      createdAt: taskAttachments.createdAt,
    })
    .from(taskAttachments)
    .leftJoin(user, eq(taskAttachments.uploadedByUserId, user.id))
    .where(
      and(
        eq(taskAttachments.taskId, taskId),
        eq(taskAttachments.organizationId, access.organizationId),
      ),
    )
    .orderBy(asc(taskAttachments.createdAt));

  return rows;
}

export async function saveTaskAttachment(
  userId: string,
  taskId: string,
  value: SaveAttachmentInput,
): Promise<{ attachmentId: string }> {
  const access = await verifyTaskAccess(userId, taskId, "edit");
  if (!access) throw DomainError.notFound("Task not found.");
  const input = finalizeTaskAttachmentSchema.parse(value);
  const verified = await verifiedTaskUpload(userId, taskId, input.uploadIntentId);
  if (verified.existingId) return { attachmentId: verified.existingId };
  if (!verified.asset) throw new UploadIntentError();
  await getOrganizationSettingsContextForUser(userId, { revalidate: true });
  const current = await verifyTaskAccess(userId, taskId, "edit");
  if (!current || current.organizationId !== access.organizationId) throw new UploadIntentError();
  const attachmentId = crypto.randomUUID();
  const tenantDb = dbForTenant(access.organizationId);
  try {
    await commitTenantMutation(
      access.organizationId,
      userId,
      tenantDb.insert(taskAttachments).values({
        id: attachmentId,
        organizationId: access.organizationId,
        taskId,
        uploadedByUserId: userId,
        storageProvider: "cloudinary",
        storageKey: verified.intent.storageKey,
        uploadIntentId: input.uploadIntentId,
        fileName: input.fileName,
        ...verified.asset,
      }),
    );
  } catch (error) {
    const [existing] = await tenantDb
      .select({ id: taskAttachments.id })
      .from(taskAttachments)
      .where(
        and(
          eq(taskAttachments.uploadIntentId, input.uploadIntentId),
          eq(taskAttachments.organizationId, access.organizationId),
          eq(taskAttachments.taskId, taskId),
          eq(taskAttachments.uploadedByUserId, userId),
        ),
      )
      .limit(1);
    if (existing) return { attachmentId: existing.id };
    throw error;
  }
  return { attachmentId };
}

export async function deleteTaskAttachment(
  userId: string,
  attachmentId: string,
  taskId?: string,
): Promise<void> {
  if (!taskId) throw DomainError.notFound("Task not found.");
  const access = await verifyTaskAccess(userId, taskId, "delete");
  if (!access) throw DomainError.notFound("Task not found.");
  const tenantDb = dbForTenant(access.organizationId);
  const [attachment] = await tenantDb
    .select({
      id: taskAttachments.id,
      organizationId: taskAttachments.organizationId,
      taskId: taskAttachments.taskId,
      uploadedByUserId: taskAttachments.uploadedByUserId,
      storageProvider: taskAttachments.storageProvider,
      storageKey: taskAttachments.storageKey,
      uploadIntentId: taskAttachments.uploadIntentId,
      resourceType: taskAttachments.resourceType,
    })
    .from(taskAttachments)
    .where(
      and(
        eq(taskAttachments.id, attachmentId),
        eq(taskAttachments.taskId, taskId),
        eq(taskAttachments.organizationId, access.organizationId),
      ),
    )
    .limit(1);
  if (!attachment) throw DomainError.notFound("Attachment not found.");
  await verifiedTaskAttachmentTarget(attachment);
  const removed = await commitTenantMutation(
    access.organizationId,
    userId,
    tenantDb
      .delete(taskAttachments)
      .where(
        and(
          eq(taskAttachments.id, attachmentId),
          eq(taskAttachments.taskId, taskId),
          eq(taskAttachments.organizationId, access.organizationId),
          eq(taskAttachments.uploadIntentId, attachment.uploadIntentId!),
          eq(taskAttachments.storageKey, attachment.storageKey),
          eq(taskAttachments.resourceType, attachment.resourceType!),
          eq(taskAttachments.uploadedByUserId, attachment.uploadedByUserId!),
        ),
      )
      .returning({ id: taskAttachments.id }),
  );
  if (!removed.length) throw DomainError.conflict("Attachment changed. Refresh and try again.");
}

export async function getSignedUploadParamsForTask(
  userId: string,
  taskId: string,
  input: TaskAttachmentUploadInput,
) {
  if (!(await verifyTaskAccess(userId, taskId, "edit")))
    throw DomainError.notFound("Task not found.");
  return reserveTaskUpload(userId, taskId, input);
}
export const getTaskAttachmentUploadAccess = (userId: string, taskId: string) =>
  verifyTaskAccess(userId, taskId, "edit");
