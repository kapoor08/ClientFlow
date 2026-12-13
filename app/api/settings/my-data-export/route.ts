import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { buildPersonalDataExport } from "@/server/gdpr/personal-export";
import { writeAuditLog } from "@/server/security/audit";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { logger } from "@/server/observability/logger";

/**
 * Returns the authenticated caller's allowlisted personal-data inventory,
 * with versioned scope and explicit exclusions. This is not a complete
 * database/provider dump or a compliance certification. See
 * docs/PERSONAL_DATA_EXPORT.md. Audit logging is best effort.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = withWorkspaceRequest(async function GET(request: Request) {
  try {
    const { userId } = await requireAuth({ action: "data-rights" });
    const payload = await buildPersonalDataExport(userId);

    try {
      const ctx = await getOrganizationSettingsContextForUser(userId);
      if (ctx) {
        await writeAuditLog({
          organizationId: ctx.organizationId,
          actorUserId: userId,
          action: "user.data_export_requested",
          entityType: "user",
          entityId: userId,
          ipAddress: request.headers.get("x-real-ip") ?? undefined,
          userAgent: request.headers.get("user-agent") ?? undefined,
          metadata: { exportVersion: payload.exportInfo.version },
        });
      }
    } catch (err) {
      logger.warn("gdpr.export.audit_log_failed", {
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }

    const filename = `clientflow-personal-data-${new Date().toISOString().slice(0, 10)}.json`;

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
