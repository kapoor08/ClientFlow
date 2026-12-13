import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { securityPolicyRequestSchema } from "@/schemas/http-requests";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import {
  getOrganizationSettingsContextForUser,
  updateSecurityPoliciesForUser,
} from "@/server/organization-settings";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";

export const GET = withWorkspaceRequest(async function GET() {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const ctx = await getOrganizationSettingsContextForUser(userId);
    if (!ctx) return NextResponse.json({ sessionTimeoutHours: null, ipAllowlist: [] });
    return NextResponse.json({
      sessionTimeoutHours: ctx.sessionTimeoutHours,
      ipAllowlist: ctx.ipAllowlist ?? [],
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
});

export const PATCH = withWorkspaceRequest(async function PATCH(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const body = await readJsonBody(request, securityPolicyRequestSchema);
    await updateSecurityPoliciesForUser(userId, {
      sessionTimeoutHours: body?.sessionTimeoutHours ?? undefined,
      ipAllowlist: body?.ipAllowlist ?? undefined,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
