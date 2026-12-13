import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { getRolePermissionsForOrg, updateRolePermissionsForUser } from "@/server/auth/permissions";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { updateRolePermissionsSchema } from "@/schemas/api-misc";

export const GET = withWorkspaceRequest(async function GET() {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const ctx = await getOrganizationSettingsContextForUser(userId);
    if (!ctx) return NextResponse.json({ error: "No organization found." }, { status: 404 });
    const permissions = await getRolePermissionsForOrg(ctx.organizationId);
    return NextResponse.json({ permissions });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const PATCH = withWorkspaceRequest(async function PATCH(request: Request) {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const body = await readJsonBody(request);
    const parsed = updateRolePermissionsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid permissions payload." },
        { status: 422 },
      );
    }

    await updateRolePermissionsForUser(userId, parsed.data.permissions);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
