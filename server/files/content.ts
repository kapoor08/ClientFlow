import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { fileUploadIntents, projects, organizationMemberships, organizations } from "@/db/schema";
import { user as users } from "@/db/auth-schema";
import { getAuthorizedFilesAccess } from "@/server/files/access";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { cloudinary } from "@/server/third-party/cloudinary";
import { ApiError } from "@/server/api/helpers";
import { uploadRatelimit } from "@/server/rate-limit";
import { UploadIntentError, UploadVerificationError } from "./errors";
import {
  assertProjectAssetScope,
  isResourceType,
  verifiedAssetMetadata,
  type ResourceType,
} from "./asset-verification";
import { declaredUploadPolicy, readBoundedUpload, validateUploadBytes } from "./content-policy";
import { PROJECT_UPLOAD_MAX_BYTES, LOGO_UPLOAD_MAX_BYTES } from "@/config/upload-policy";
import { pendingTaskUpload } from "@/server/task-attachments/uploads";
import { taskAttachmentUploadIntents } from "@/db/schema";

async function throttle(org: string, user: string) {
  const result = await uploadRatelimit.limit(`${org}:${user}`);
  if (!result.success)
    throw new ApiError(
      "Too many uploads. Try again later.",
      429,
      "UPLOAD_RATE_LIMITED",
      Math.max(1, Math.ceil((result.reset - Date.now()) / 1000)),
    );
}
async function put(
  bytes: Buffer,
  key: string,
  resourceType: ResourceType,
  maxBytes = PROJECT_UPLOAD_MAX_BYTES,
) {
  const response = await new Promise<Record<string, unknown>>((resolve, reject) => {
    try {
      const stream = cloudinary.uploader.upload_stream(
        {
          public_id: key,
          resource_type: resourceType,
          type: "upload",
          overwrite: false,
          timeout: 30000,
        },
        (error, result) => {
          if (error || !result) reject(new UploadVerificationError());
          else resolve(result);
        },
      );
      stream.on("error", () => reject(new UploadVerificationError()));
      stream.end(bytes);
    } catch {
      reject(new UploadVerificationError());
    }
  });
  const asset = verifiedAssetMetadata(
    response,
    key,
    resourceType,
    process.env.CLOUDINARY_CLOUD_NAME ?? "",
  );
  if (asset.sizeBytes > maxBytes) throw new UploadVerificationError();
  return asset;
}
async function pending(user: string, id: string) {
  const access = await getAuthorizedFilesAccess(user, "create");
  if (!access?.canWrite) throw new ApiError("Upload access denied.", 403);
  const tenantDb = dbForTenant(access.organizationId);
  const [intent] = await tenantDb
    .select({
      id: fileUploadIntents.id,
      key: fileUploadIntents.storageKey,
      projectId: fileUploadIntents.projectId,
      resourceType: fileUploadIntents.resourceType,
      org: fileUploadIntents.organizationId,
    })
    .from(fileUploadIntents)
    .innerJoin(
      projects,
      and(
        eq(projects.id, fileUploadIntents.projectId),
        eq(projects.organizationId, fileUploadIntents.organizationId),
        isNull(projects.deletedAt),
      ),
    )
    .innerJoin(
      organizationMemberships,
      and(
        eq(organizationMemberships.organizationId, fileUploadIntents.organizationId),
        eq(organizationMemberships.userId, user),
        eq(organizationMemberships.status, "active"),
      ),
    )
    .innerJoin(
      users,
      and(
        eq(users.id, organizationMemberships.userId),
        eq(users.isSuspended, false),
        isNull(users.deletedAt),
      ),
    )
    .innerJoin(
      organizations,
      and(
        eq(organizations.id, fileUploadIntents.organizationId),
        eq(organizations.status, "active"),
      ),
    )
    .where(
      and(
        eq(fileUploadIntents.id, id),
        eq(fileUploadIntents.userId, user),
        eq(fileUploadIntents.organizationId, access.organizationId),
        eq(fileUploadIntents.state, "pending"),
        eq(fileUploadIntents.uploadProtocol, "bounded-v1"),
        sql`${fileUploadIntents.expiresAt}>clock_timestamp() at time zone 'UTC'`,
      ),
    )
    .limit(1);
  if (!intent || !isResourceType(intent.resourceType)) throw new UploadIntentError();
  assertProjectAssetScope(intent.org, intent.projectId, intent.id, intent.key, intent.resourceType);
  return { ...intent, resourceType: intent.resourceType };
}
export async function uploadProjectContent(user: string, id: string, request: Request) {
  const intent = await pending(user, id);
  await throttle(intent.org, user);
  const mime = request.headers.get("content-type")?.split(";")[0].toLowerCase() ?? "";
  // Raw keys retain the reserved extension. For media, validate the filename
  // hint and the resource independently; neither can choose the provider key.
  let name: string;
  try {
    name =
      intent.resourceType === "raw"
        ? intent.key.split("/").at(-1)!
        : decodeURIComponent(request.headers.get("x-file-name") ?? "");
  } catch {
    throw new ApiError("Invalid upload filename.", 422);
  }
  const policy = declaredUploadPolicy(name, mime);
  if (policy.resourceType !== intent.resourceType)
    throw new ApiError("Upload type differs from its reservation.", 415, "UPLOAD_TYPE_UNSUPPORTED");
  const bytes = await readBoundedUpload(request, PROJECT_UPLOAD_MAX_BYTES);
  validateUploadBytes(bytes, policy.mimeType);
  await getOrganizationSettingsContextForUser(user, { revalidate: true });
  await pending(user, id); // Recheck revocation, cancellation, project and expiry after receiving the body.
  await put(bytes, intent.key, intent.resourceType);
  const tenantDb = dbForTenant(intent.org);
  const marked = await tenantDb
    .update(fileUploadIntents)
    .set({ contentVerifiedAt: sql`clock_timestamp() at time zone 'UTC'` })
    .where(
      and(
        eq(fileUploadIntents.id, id),
        eq(fileUploadIntents.userId, user),
        eq(fileUploadIntents.organizationId, intent.org),
        eq(fileUploadIntents.state, "pending"),
        sql`${fileUploadIntents.expiresAt}>clock_timestamp() at time zone 'UTC'`,
      ),
    )
    .returning({ id: fileUploadIntents.id });
  if (!marked.length) throw new UploadIntentError();
  return { publicId: intent.key };
}
export async function uploadBrandingContent(user: string, request: Request) {
  const context = await getOrganizationSettingsContextForUser(user);
  if (!context?.canManageSettings || !/^[a-zA-Z0-9_-]{1,256}$/.test(context.organizationId))
    throw new ApiError("Only administrators can upload branding.", 403);
  await throttle(context.organizationId, user);
  let name: string;
  try {
    name = decodeURIComponent(request.headers.get("x-file-name") ?? "");
  } catch {
    throw new ApiError("Invalid upload filename.", 422);
  }
  const policy = declaredUploadPolicy(name, request.headers.get("content-type"), undefined, true);
  const bytes = await readBoundedUpload(request, LOGO_UPLOAD_MAX_BYTES);
  validateUploadBytes(bytes, policy.mimeType);
  const current = await getOrganizationSettingsContextForUser(user, { revalidate: true });
  if (!current?.canManageSettings || current.organizationId !== context.organizationId)
    throw new ApiError("Branding access changed.", 403);
  const key = `clientflow/${context.organizationId}/org-logos/${crypto.randomUUID()}`;
  const asset = await put(bytes, key, "image", LOGO_UPLOAD_MAX_BYTES);
  return { logoUrl: asset.storageUrl };
}
export async function uploadTaskContent(user: string, task: string, request: Request) {
  const id = request.headers.get("x-upload-intent") ?? "";
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new UploadIntentError();
  const intent = await pendingTaskUpload(user, task, id);
  await throttle(intent.organizationId, user);
  let name: string;
  try {
    name =
      intent.resourceType === "raw"
        ? intent.storageKey.split("/").at(-1)!
        : decodeURIComponent(request.headers.get("x-file-name") ?? "");
  } catch {
    throw new ApiError("Invalid filename.", 422);
  }
  const policy = declaredUploadPolicy(name, request.headers.get("content-type"));
  if (policy.resourceType !== intent.resourceType)
    throw new ApiError("Upload type differs from its reservation.", 415, "UPLOAD_TYPE_UNSUPPORTED");
  const bytes = await readBoundedUpload(request, PROJECT_UPLOAD_MAX_BYTES);
  validateUploadBytes(bytes, policy.mimeType);
  await getOrganizationSettingsContextForUser(user, { revalidate: true });
  await pendingTaskUpload(user, task, id);
  const asset = await put(bytes, intent.storageKey, intent.resourceType);
  const tenantDb = dbForTenant(intent.organizationId);
  const marked = await tenantDb
    .update(taskAttachmentUploadIntents)
    .set({
      contentVerifiedAt: sql`clock_timestamp() at time zone 'UTC'`,
      verifiedUrl: asset.storageUrl,
      verifiedMime: asset.mimeType,
      verifiedBytes: asset.sizeBytes,
    })
    .where(
      and(
        eq(taskAttachmentUploadIntents.id, id),
        eq(taskAttachmentUploadIntents.userId, user),
        eq(taskAttachmentUploadIntents.state, "pending"),
        sql`${taskAttachmentUploadIntents.expiresAt}>clock_timestamp() at time zone 'UTC'`,
      ),
    )
    .returning({ id: taskAttachmentUploadIntents.id });
  if (!marked.length) throw new UploadIntentError();
  return { publicId: intent.storageKey };
}
