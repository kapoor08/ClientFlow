import { reportDiagnostic } from "@/server/observability/diagnostics";
import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { apiErrorResponse } from "@/server/api/helpers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { writeAuditLog } from "@/server/security/audit";
import { isValidPowerAutomateUrl } from "@/server/integrations/teams/client";
import { upsertTeamsIntegration } from "@/server/integrations/teams/repository";
import type { TeamsIntegrationConfig } from "@/db/schema";

/**
 * Save (or replace) the org's Teams integration. Unlike Slack there is no
 * OAuth round-trip - the user pastes the Power Automate webhook URL they
 * generated in the Teams Workflows app, plus a friendly label so they
 * remember which channel/team it points at.
 */
const ConnectInput = z.object({
  webhookUrl: z.string().min(1, "Webhook URL is required."),
  channelLabel: z.string().trim().max(120).optional().nullable(),
});

export const POST = withWorkspaceRequest(async function POST(req: NextRequest) {
  try {
    const session = await getServerSession({ feature: "settings" });
    if (!session?.user) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }

    const ctx = await getOrganizationSettingsContextForUser(session.user.id);
    if (!ctx) return NextResponse.json({ error: "no_org" }, { status: 403 });
    if (!ctx.canManageSettings) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    const body: unknown = await readJsonBody(req);

    const parsed = ConnectInput.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "invalid_input" },
        { status: 422 },
      );
    }

    const webhookUrl = parsed.data.webhookUrl.trim();
    if (!isValidPowerAutomateUrl(webhookUrl)) {
      return NextResponse.json(
        {
          error:
            "URL doesn't look like a Power Automate webhook. It should start with https:// and end with the Logic Apps host (logic.azure.com).",
        },
        { status: 422 },
      );
    }

    const config: TeamsIntegrationConfig = {
      webhookUrl,
      channelLabel: parsed.data.channelLabel?.trim() || null,
    };

    await upsertTeamsIntegration({
      organizationId: ctx.organizationId,
      config,
      installedByUserId: session.user.id,
    });

    writeAuditLog({
      organizationId: ctx.organizationId,
      actorUserId: session.user.id,
      action: "integration.teams.connected",
      entityType: "integration",
      entityId: "teams",
      metadata: { channelLabel: config.channelLabel },
    }).catch((error: unknown) =>
      reportDiagnostic("error", "application.app.api.integrations.teams.connect.route", error),
    );

    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
