import { dbForTenant } from "@/server/db/tenant-db";
import { boundedPaginationOptions } from "@/schemas/pagination";
import { DomainError } from "@/server/domain-errors";
import "server-only";

import { commitTenantMutation } from "@/server/outbox/commit";
import { and, asc, count, desc, eq, gte, ilike, lte, isNull, sql } from "drizzle-orm";
import { clients, projectFiles, projects } from "@/db/schema";
import {
  DEFAULT_PAGE_SIZE,
  buildPaginationMeta,
  paginationOffset,
  type PaginationMeta,
} from "@/utils/pagination";

import {
  reserveProjectUpload,
  verifiedProjectUpload,
  verifiedFileDeletionTarget,
  type SignedProjectUpload,
} from "@/server/files/uploads";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { finalizeProjectFileSchema, type FinalizeProjectFileInput } from "@/schemas/files";
import { LOGO_UPLOAD_MAX_BYTES } from "@/config/upload-policy";
import { ApiError } from "@/server/api/helpers";
import { UploadIntentError } from "@/server/files/errors";
import {
  getAuthorizedFilesAccess,
  getFilesReadScope,
  fileProjectScope,
  activeFileProject,
  type FilesModuleAccess,
} from "@/server/files/access";

export type { FilesModuleAccess };

export type ProjectFile = {
  id: string;
  projectId: string;
  storageKey: string;
  storageUrl: string;
  fileName: string;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: Date;
};

export type OrgFileListItem = {
  id: string;
  projectId: string;
  projectName: string | null;
  clientId: string | null;
  clientName: string | null;
  storageUrl: string;
  fileName: string;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: Date;
};

export type SaveFileInput = FinalizeProjectFileInput & {
  /** Compatibility only; these fields are discarded before verification. */
  storageUrl?: unknown;
  mimeType?: unknown;
  sizeBytes?: unknown;
};

export async function getFilesModuleAccessForUser(
  userId: string,
): Promise<FilesModuleAccess | null> {
  return getAuthorizedFilesAccess(userId);
}

export async function listFilesForProject(
  userId: string,
  projectId: string,
): Promise<{ access: FilesModuleAccess | null; files: ProjectFile[] }> {
  const access = await getFilesModuleAccessForUser(userId);
  if (!access) return { access: null, files: [] };

  const scope = await getFilesReadScope(userId, access);

  const tenantDb = dbForTenant(access.organizationId);
  const rows = await tenantDb
    .select({
      id: projectFiles.id,
      projectId: projectFiles.projectId,
      storageKey: projectFiles.storageKey,
      storageUrl: projectFiles.storageUrl,
      fileName: projectFiles.fileName,
      mimeType: projectFiles.mimeType,
      sizeBytes: projectFiles.sizeBytes,
      createdAt: projectFiles.createdAt,
    })
    .from(projectFiles)
    .where(
      and(
        eq(projectFiles.organizationId, access.organizationId),
        eq(projectFiles.projectId, projectId),
        scope,
      ),
    )
    .orderBy(asc(projectFiles.createdAt), asc(projectFiles.id));

  return { access, files: rows };
}

const SORTABLE_FILE_COLUMNS = {
  fileName: projectFiles.fileName,
  sizeBytes: projectFiles.sizeBytes,
  createdAt: projectFiles.createdAt,
} as const;

type FileSortKey = keyof typeof SORTABLE_FILE_COLUMNS;

function resolveFileSort(sort: string | undefined, order: "asc" | "desc") {
  const col =
    SORTABLE_FILE_COLUMNS[
      (sort as FileSortKey) in SORTABLE_FILE_COLUMNS ? (sort as FileSortKey) : "createdAt"
    ];
  return order === "asc" ? asc(col) : desc(col);
}

export async function listAllFilesForUser(
  userId: string,
  options: {
    query?: string;
    page?: number;
    pageSize?: number;
    sort?: string;
    order?: "asc" | "desc";
    dateFrom?: Date;
    dateTo?: Date;
    projectId?: string;
  } = {},
): Promise<{
  access: FilesModuleAccess | null;
  files: OrgFileListItem[];
  pagination: PaginationMeta;
}> {
  const access = await getFilesModuleAccessForUser(userId);
  const emptyPagination = buildPaginationMeta(0, 1, DEFAULT_PAGE_SIZE);
  if (!access) return { access: null, files: [], pagination: emptyPagination };

  options = boundedPaginationOptions(options, DEFAULT_PAGE_SIZE);
  const {
    query = "",
    page = 1,
    pageSize = DEFAULT_PAGE_SIZE,
    sort,
    order = "desc",
    dateFrom,
    dateTo,
    projectId,
  } = options;
  const trimmedQuery = query.trim();
  const scope = await getFilesReadScope(userId, access);

  const whereClause = and(
    eq(projectFiles.organizationId, access.organizationId),
    scope,
    trimmedQuery ? ilike(projectFiles.fileName, `%${trimmedQuery}%`) : undefined,
    dateFrom ? gte(projectFiles.createdAt, dateFrom) : undefined,
    dateTo ? lte(projectFiles.createdAt, dateTo) : undefined,
    projectId ? eq(projectFiles.projectId, projectId) : undefined,
  );

  const tenantDb = dbForTenant(access.organizationId);
  const [{ total }] = await tenantDb
    .select({ total: count() })
    .from(projectFiles)
    .where(whereClause);

  const rows = await tenantDb
    .select({
      id: projectFiles.id,
      projectId: projectFiles.projectId,
      projectName: access.canReadProjects ? projects.name : sql<null>`NULL`,
      clientId: access.canReadClients ? clients.id : sql<null>`NULL`,
      clientName: access.canReadClients ? clients.name : sql<null>`NULL`,
      storageUrl: projectFiles.storageUrl,
      fileName: projectFiles.fileName,
      mimeType: projectFiles.mimeType,
      sizeBytes: projectFiles.sizeBytes,
      createdAt: projectFiles.createdAt,
    })
    .from(projectFiles)
    .innerJoin(
      projects,
      and(
        eq(projectFiles.projectId, projects.id),
        eq(projectFiles.organizationId, projects.organizationId),
        isNull(projects.deletedAt),
      ),
    )
    .leftJoin(
      clients,
      and(
        eq(projects.clientId, clients.id),
        eq(projects.organizationId, clients.organizationId),
        isNull(clients.deletedAt),
      ),
    )
    .where(whereClause)
    .orderBy(resolveFileSort(sort, order), asc(projectFiles.id))
    .limit(pageSize)
    .offset(paginationOffset(page, pageSize));

  return {
    access,
    files: rows,
    pagination: buildPaginationMeta(total, page, pageSize),
  };
}

export async function saveFileForUser(
  userId: string,
  input: SaveFileInput,
): Promise<{ fileId: string }> {
  const access = await getAuthorizedFilesAccess(userId, "create");
  if (!access) throw DomainError.forbidden("No active organization found.");
  if (!access.canWrite) throw DomainError.forbidden("You do not have permission to upload files.");

  input = finalizeProjectFileSchema.parse(input);

  // Provider verification and access checks precede the authoritative commit.
  const tenantDb = dbForTenant(access.organizationId);
  const [project] = await tenantDb
    .select({ id: projects.id })
    .from(projects)
    .where(activeFileProject(access.organizationId, input.projectId))
    .limit(1);

  if (!project) throw DomainError.notFound("Project not found.");

  const upload = await verifiedProjectUpload(
    access.organizationId,
    userId,
    input.projectId,
    input.uploadIntentId,
    input.storageKey,
  );
  if (upload.existingFileId) return { fileId: upload.existingFileId };
  if (!upload.asset) throw new Error("Uploaded asset is unavailable.");

  const fileId = crypto.randomUUID();

  try {
    await commitTenantMutation(
      access.organizationId,
      userId,
      tenantDb.insert(projectFiles).values({
        id: fileId,
        organizationId: access.organizationId,
        projectId: input.projectId,
        uploadedByUserId: userId,
        storageProvider: "cloudinary",
        storageKey: input.storageKey,
        uploadIntentId: input.uploadIntentId,
        storageUrl: upload.asset.storageUrl,
        resourceType: upload.asset.resourceType,
        fileName: input.fileName,
        mimeType: upload.asset.mimeType,
        sizeBytes: upload.asset.sizeBytes,
      }),
    );
  } catch (error) {
    // Concurrent finalization may have committed the same intent already.
    const [existing] = await tenantDb
      .select({ id: projectFiles.id })
      .from(projectFiles)
      .where(
        and(
          eq(projectFiles.uploadIntentId, input.uploadIntentId),
          eq(projectFiles.organizationId, access.organizationId),
          eq(projectFiles.uploadedByUserId, userId),
        ),
      )
      .limit(1);
    if (existing) return { fileId: existing.id };
    throw error;
  }

  // PostgreSQL captured audit and delivery intents with the file/quota/intent
  // transaction. Provider work must never run after this commit in the request.
  return { fileId };
}

export async function deleteFileForUser(userId: string, fileId: string): Promise<void> {
  const access = await getAuthorizedFilesAccess(userId, "delete");
  if (!access) throw DomainError.forbidden("No active organization found.");
  if (!access.canDelete) throw DomainError.forbidden("You do not have permission to delete files.");

  const tenantDb = dbForTenant(access.organizationId);
  const [file] = await tenantDb
    .select({
      id: projectFiles.id,
      storageKey: projectFiles.storageKey,
      mimeType: projectFiles.mimeType,
      fileName: projectFiles.fileName,
      projectId: projectFiles.projectId,
      organizationId: projectFiles.organizationId,
      uploadedByUserId: projectFiles.uploadedByUserId,
      uploadIntentId: projectFiles.uploadIntentId,
      storageProvider: projectFiles.storageProvider,
      resourceType: projectFiles.resourceType,
    })
    .from(projectFiles)
    .where(
      and(
        eq(projectFiles.id, fileId),
        eq(projectFiles.organizationId, access.organizationId),
        fileProjectScope(access.organizationId),
      ),
    )
    .limit(1);

  if (!file) throw DomainError.notFound("File not found.");

  await verifiedFileDeletionTarget(file);
  // The deletion trigger retires the receipt and captures audit in this same
  // transaction. Provider deletion runs only from the durable cleanup worker.
  const removed = await commitTenantMutation(
    access.organizationId,
    userId,
    tenantDb
      .delete(projectFiles)
      .where(
        and(
          eq(projectFiles.id, fileId),
          eq(projectFiles.organizationId, access.organizationId),
          fileProjectScope(access.organizationId),
          eq(projectFiles.storageKey, file.storageKey),
          eq(projectFiles.projectId, file.projectId),
          eq(projectFiles.uploadedByUserId, file.uploadedByUserId!),
          eq(projectFiles.storageProvider, file.storageProvider),
          eq(projectFiles.uploadIntentId, file.uploadIntentId!),
          eq(projectFiles.resourceType, file.resourceType!),
        ),
      )
      .returning({ id: projectFiles.id }),
  );
  if (!removed.length) throw new ApiError("File changed. Refresh and try again.", 409);
}

export async function getSignedUploadParams(
  userId: string,
  projectId: string,
  fileName = "upload.bin",
  mimeType: string | null = null,
  sizeBytes?: number,
): Promise<SignedProjectUpload> {
  const access = await getAuthorizedFilesAccess(userId, "create");
  if (!access) throw DomainError.forbidden("No active organization found.");
  if (!access.canWrite) throw DomainError.forbidden("You do not have permission to upload files.");

  const tenantDb = dbForTenant(access.organizationId);
  const [project] = await tenantDb
    .select({ id: projects.id })
    .from(projects)
    .where(activeFileProject(access.organizationId, projectId))
    .limit(1);
  // Preserve the reservation endpoint's existing unavailable-intent contract.
  if (!project) throw new UploadIntentError();
  return reserveProjectUpload(
    access.organizationId,
    projectId,
    userId,
    fileName,
    mimeType,
    sizeBytes,
  );
}

/**
 * Generates a Cloudinary signed upload for a named folder (e.g. org-logos).
 * Used by the branding settings page. Scoped to the user's organization.
 */
export async function getSignedUploadParamsForFolder(
  userId: string,
  folderName: string,
): Promise<{ uploadUrl: string; maxBytes: number }> {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context?.canManageSettings)
    throw new ApiError("Only administrators can upload branding.", 403);
  if (folderName !== "org-logos") throw new ApiError("Unsupported upload scope.", 422);
  return { uploadUrl: "/api/files/branding-content", maxBytes: LOGO_UPLOAD_MAX_BYTES };
}
