import { dbForTenant } from "@/server/db/tenant-db";
import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { getAuthorizedTaskContext } from "@/server/auth/task-access";
import { taskAttachments, tasks, projects } from "@/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { cloudinary } from "@/server/third-party/cloudinary";
import { verifiedTaskAttachmentTarget } from "@/server/task-attachments/uploads";

/**
 * GET /api/tasks/attachments/proxy?id=<attachmentId>
 *
 * Fetches an API download URL only after tenant authorization and validation
 * of the committed upload receipt. Legacy metadata cannot authorize a download.
 */
export const GET = withWorkspaceRequest(async function GET(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "tasks" });

    const attachmentId = request.nextUrl.searchParams.get("id");
    if (!attachmentId) throw new ApiError("Missing id parameter.", 400);

    const context = await getAuthorizedTaskContext(userId, "read");
    if (!context) throw new ApiError("No active organization found.", 403);

    const [attachment] = await dbForTenant(context.organizationId)
      .select({
        storageKey: taskAttachments.storageKey,
        storageUrl: taskAttachments.storageUrl,
        mimeType: taskAttachments.mimeType,
        fileName: taskAttachments.fileName,
        organizationId: taskAttachments.organizationId,
        taskId: taskAttachments.taskId,
        uploadedByUserId: taskAttachments.uploadedByUserId,
        storageProvider: taskAttachments.storageProvider,
        uploadIntentId: taskAttachments.uploadIntentId,
        resourceType: taskAttachments.resourceType,
      })
      .from(taskAttachments)
      .innerJoin(
        tasks,
        and(
          eq(taskAttachments.taskId, tasks.id),
          eq(tasks.organizationId, context.organizationId),
          isNull(tasks.deletedAt),
        ),
      )
      .innerJoin(
        projects,
        and(
          eq(tasks.projectId, projects.id),
          eq(projects.organizationId, context.organizationId),
          isNull(projects.deletedAt),
        ),
      )
      .where(
        and(
          eq(taskAttachments.id, attachmentId),
          eq(taskAttachments.organizationId, context.organizationId),
        ),
      )
      .limit(1);

    if (!attachment) throw new ApiError("Attachment not found.", 404);
    if (!attachment.storageUrl || !attachment.storageKey) {
      throw new ApiError("Attachment has no URL.", 404);
    }

    const { resourceType } = await verifiedTaskAttachmentTarget(attachment);

    // Format comes from verified canonical metadata, never the caller's display name.
    const ext = new URL(attachment.storageUrl).pathname.match(/\.([a-zA-Z0-9]{1,16})$/)?.[1] ?? "";

    // private_download_url generates:
    //   https://api.cloudinary.com/v1_1/{cloud}/{resource_type}/download
    //     ?public_id=...&format=...&api_key=...&timestamp=...&signature=...
    // Receipt-bound assets use the upload delivery namespace exclusively.
    const downloadUrl = cloudinary.utils.private_download_url(attachment.storageKey, ext, {
      resource_type: resourceType as "image" | "video" | "raw",
      type: "upload",
      expires_at: Math.floor(Date.now() / 1000) + 300,
      attachment: false,
    });

    const upstream = await fetch(downloadUrl);
    if (!upstream.ok) {
      throw new ApiError(`Upstream fetch failed: ${upstream.status}`, 502);
    }

    const contentType =
      attachment.mimeType ?? upstream.headers.get("content-type") ?? "application/octet-stream";

    const safeFileName = encodeURIComponent(attachment.fileName ?? "file");

    return new NextResponse(upstream.body, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `inline; filename*=UTF-8''${safeFileName}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
