import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import {
  getOrganizationSettingsContextForUser,
  updateSsoConfigForUser,
} from "@/server/organization-settings";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { updateSsoConfigSchema } from "@/schemas/api-misc";
import { SSO_CALLBACK_PATH } from "@/schemas/sso";

export const GET = withWorkspaceRequest(async function GET() {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const ctx = await getOrganizationSettingsContextForUser(userId);
    const callbackUrl = new URL(
      SSO_CALLBACK_PATH,
      process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
    ).toString();
    return NextResponse.json({ ssoConfig: ctx?.ssoConfig ?? null, callbackUrl });
  } catch (err) {
    return apiErrorResponse(err);
  }
});

export const PATCH = withWorkspaceRequest(async function PATCH(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const body = await readJsonBody(request);
    const parsed = updateSsoConfigSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(parsed.error.issues[0]?.message ?? "Invalid SSO config.", 422);
    }
    await updateSsoConfigForUser(userId, parsed.data.ssoConfig);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
