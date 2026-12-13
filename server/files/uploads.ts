import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { fileUploadIntents, projectFiles } from "@/db/schema";
import { cloudinary } from "@/server/third-party/cloudinary";
import { UploadIntentError, UploadVerificationError, UnverifiedFileAssetError } from "./errors";
import {
  assertProjectAssetScope,
  isResourceType,
  RESOURCE_TYPES,
  verifiedAssetMetadata,
} from "./asset-verification";
import { declaredUploadPolicy } from "./content-policy";
import { PROJECT_UPLOAD_MAX_BYTES } from "@/config/upload-policy";

export type SignedProjectUpload = {
  uploadUrl: string;
  expiresAt: string;
  maxBytes: number;
  folder: string;
  publicId: string;
  resourceType: "image" | "video" | "raw";
  uploadIntentId: string;
  overwrite: false;
};
export async function reserveProjectUpload(
  organizationId: string,
  projectId: string,
  userId: string,
  fileName: string,
  mimeType: string | null,
  sizeBytes?: number,
): Promise<SignedProjectUpload> {
  const secret = process.env.CLOUDINARY_API_SECRET,
    cloudName = process.env.CLOUDINARY_CLOUD_NAME,
    apiKey = process.env.CLOUDINARY_API_KEY;
  if (!secret || !cloudName || !apiKey) throw new Error("Uploads are not configured.");
  const id = crypto.randomUUID();
  const { resourceType } = declaredUploadPolicy(fileName, mimeType, sizeBytes);
  const extension = fileName.match(/\.[a-zA-Z0-9]{1,16}$/)?.[0] ?? ".bin";
  const folder = `clientflow/${organizationId}/projects/${projectId}`;
  const publicId = `${folder}/${id}${resourceType === "raw" ? extension : ""}`;
  assertProjectAssetScope(organizationId, projectId, id, publicId, resourceType);
  const tenantDb = dbForTenant(organizationId);
  const [intent] = await tenantDb
    .insert(fileUploadIntents)
    .values({
      id,
      organizationId,
      projectId,
      userId,
      storageKey: publicId,
      resourceType,
      uploadProtocol: "bounded-v1",
      expiresAt: sql`(clock_timestamp() at time zone 'UTC') + interval '15 minutes'`,
      cleanupAfter: sql`(clock_timestamp() at time zone 'UTC') + interval '15 minutes'`,
      createdAt: sql`clock_timestamp() at time zone 'UTC'`,
    })
    .returning({ expiresAt: fileUploadIntents.expiresAt });
  return {
    uploadUrl: `/api/files/uploads/${id}/content`,
    expiresAt: intent.expiresAt.toISOString(),
    maxBytes: PROJECT_UPLOAD_MAX_BYTES,
    folder,
    publicId,
    resourceType,
    uploadIntentId: id,
    overwrite: false,
  };
}
export async function cancelProjectUpload(organizationId: string, userId: string, id: string) {
  // A failed/ambiguous browser response must never delete a committed asset.
  const tenantDb = dbForTenant(organizationId);
  await tenantDb
    .update(fileUploadIntents)
    .set({ state: "cleanup", cleanupAfter: sql`clock_timestamp() at time zone 'UTC'` })
    .where(
      and(
        eq(fileUploadIntents.id, id),
        eq(fileUploadIntents.organizationId, organizationId),
        eq(fileUploadIntents.userId, userId),
        eq(fileUploadIntents.state, "pending"),
      ),
    );
}
export async function verifiedProjectUpload(
  organizationId: string,
  userId: string,
  projectId: string,
  id: string,
  storageKey: string,
) {
  const tenantDb = dbForTenant(organizationId);
  const [intent] = await tenantDb
    .select()
    .from(fileUploadIntents)
    .where(
      and(
        eq(fileUploadIntents.id, id),
        eq(fileUploadIntents.organizationId, organizationId),
        eq(fileUploadIntents.projectId, projectId),
        eq(fileUploadIntents.userId, userId),
        eq(fileUploadIntents.storageKey, storageKey),
      ),
    )
    .limit(1);
  if (!intent) throw new UploadIntentError();
  assertProjectAssetScope(organizationId, projectId, id, storageKey, intent.resourceType);
  const [existing] = await tenantDb
    .select({ id: projectFiles.id })
    .from(projectFiles)
    .where(
      and(
        eq(projectFiles.uploadIntentId, id),
        eq(projectFiles.organizationId, organizationId),
        eq(projectFiles.uploadedByUserId, userId),
        eq(projectFiles.projectId, projectId),
        eq(projectFiles.storageKey, storageKey),
        sql`${projectFiles.resourceType} is not distinct from ${intent.resourceType}`,
      ),
    )
    .limit(1);
  if (existing) return { existingFileId: existing.id };
  if (
    intent.state !== "pending" ||
    !isResourceType(intent.resourceType) ||
    intent.uploadProtocol !== "bounded-v1" ||
    !intent.contentVerifiedAt
  )
    throw new UploadIntentError();
  try {
    const asset = await cloudinary.api.resource(storageKey, {
      resource_type: intent.resourceType,
      type: "upload",
    });
    const metadata = verifiedAssetMetadata(
      asset,
      storageKey,
      intent.resourceType,
      process.env.CLOUDINARY_CLOUD_NAME ?? "",
    );
    if (metadata.sizeBytes > PROJECT_UPLOAD_MAX_BYTES) throw new UploadVerificationError();
    return { asset: metadata };
  } catch (error) {
    if ((error as { http_code?: number } | null)?.http_code === 404) throw new UploadIntentError();
    throw new UploadVerificationError();
  }
}

/** Never destroy an asset using a legacy or caller-supplied key/MIME alone. */
export async function verifiedFileDeletionTarget(file: {
  organizationId: string;
  projectId: string;
  uploadedByUserId: string | null;
  uploadIntentId: string | null;
  storageKey: string;
  storageProvider: string;
  resourceType: string | null;
}) {
  if (
    file.storageProvider !== "cloudinary" ||
    !file.uploadIntentId ||
    !file.uploadedByUserId ||
    !isResourceType(file.resourceType)
  )
    throw new UnverifiedFileAssetError();
  try {
    assertProjectAssetScope(
      file.organizationId,
      file.projectId,
      file.uploadIntentId,
      file.storageKey,
      file.resourceType,
    );
  } catch {
    throw new UnverifiedFileAssetError();
  }
  const tenantDb = dbForTenant(file.organizationId);
  const [intent] = await tenantDb
    .select({ id: fileUploadIntents.id })
    .from(fileUploadIntents)
    .where(
      and(
        eq(fileUploadIntents.id, file.uploadIntentId),
        eq(fileUploadIntents.organizationId, file.organizationId),
        eq(fileUploadIntents.projectId, file.projectId),
        eq(fileUploadIntents.userId, file.uploadedByUserId),
        eq(fileUploadIntents.storageKey, file.storageKey),
        eq(fileUploadIntents.resourceType, file.resourceType),
        eq(fileUploadIntents.state, "committed"),
      ),
    )
    .limit(1);
  if (!intent) throw new UnverifiedFileAssetError();
  return { storageKey: file.storageKey, resourceType: file.resourceType };
}

/** Idempotent exact-key deletion; keep retrying through the late-upload grace
 * window. Never enumerate or delete a caller-supplied Cloudinary prefix.
 */
export async function cleanupProjectUploads(limit = 10) {
  const startDeadline = Date.now() + 150000;
  const batchSize = Number.isFinite(limit) ? Math.min(Math.max(Math.trunc(limit), 1), 50) : 10;
  const token = crypto.randomUUID();
  const claimed = await db.execute(sql`with candidates as (
    select i.id from ${fileUploadIntents} i where (
      (i.state='pending' and i.expires_at <= (clock_timestamp() at time zone 'UTC')) or
      (i.state in ('cleanup','deleting') and i.cleanup_after <= (clock_timestamp() at time zone 'UTC'))
    ) and not exists (select 1 from ${projectFiles} f where f.upload_intent_id=i.id or f.storage_key=i.storage_key)
    order by i.cleanup_after,i.id limit ${batchSize} for update of i skip locked
  ) update ${fileUploadIntents} i set state=case when i.state='deleting' then 'deleting' else 'cleanup' end,
    cleanup_token=${token},cleanup_after=(clock_timestamp() at time zone 'UTC')+interval '5 minutes'
    from candidates c where i.id=c.id returning i.id,i.storage_key,i.organization_id,i.project_id,i.resource_type,i.state,
      i.expires_at+interval '24 hours' <= (clock_timestamp() at time zone 'UTC') as final_pass`);
  const rows = claimed.rows as {
    id: string;
    storage_key: string;
    organization_id: string;
    project_id: string;
    resource_type: string | null;
    final_pass: boolean;
    state: string;
  }[];
  const clean = async (row: (typeof rows)[number]) => {
    try {
      if (row.resource_type !== null && !isResourceType(row.resource_type))
        throw new UploadIntentError();
      assertProjectAssetScope(
        row.organization_id,
        row.project_id,
        row.id,
        row.storage_key,
        row.resource_type,
      );
      // The REST resource namespace is outside the signed upload parameters.
      // Reclaim this one owned UUID key in all namespaces, including a client
      // upload sent to the wrong endpoint. Never expand to a folder/prefix.
      // Committed deletion receipts already bind the resource namespace;
      // abandoned legacy uploads may have used any namespace.
      const resources = row.state === "deleting" ? [row.resource_type] : RESOURCE_TYPES;
      for (const resource_type of resources) {
        if (!isResourceType(resource_type)) throw new UploadIntentError();
        // The installed SDK implements timeout for destroy's HTTP request,
        // although its narrower destroy overload omits that shared option.
        const options = {
          resource_type,
          type: "upload" as const,
          invalidate: true,
          timeout: 30000,
        };
        const result = await cloudinary.uploader.destroy(row.storage_key, options);
        if (!["ok", "not found"].includes(result.result))
          throw new Error("Cleanup not acknowledged.");
      }
      await db
        .update(fileUploadIntents)
        .set({
          state: row.final_pass ? "cleaned" : row.state,
          cleanupToken: null,
          lastError: null,
          cleanupAfter: sql`(clock_timestamp() at time zone 'UTC')+interval '30 minutes'`,
        })
        .where(and(eq(fileUploadIntents.id, row.id), eq(fileUploadIntents.cleanupToken, token)));
    } catch {
      await db
        .update(fileUploadIntents)
        .set({
          lastError: "Provider cleanup requires retry.",
          cleanupToken: null,
          cleanupAfter: sql`(clock_timestamp() at time zone 'UTC')+interval '30 minutes'`,
        })
        .where(and(eq(fileUploadIntents.id, row.id), eq(fileUploadIntents.cleanupToken, token)));
    }
  };
  // Five bounded provider operations at a time keep the default batch within
  // the cron's 300-second budget and the five-minute lease, even on timeouts.
  // Larger requested batches stop starting work after 150 seconds; unstarted
  // claims are recovered by lease expiration without losing their receipts.
  for (let offset = 0; offset < rows.length && Date.now() < startDeadline; offset += 5) {
    const results = await Promise.allSettled(rows.slice(offset, offset + 5).map(clean));
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  }
  return { examined: rows.length };
}
