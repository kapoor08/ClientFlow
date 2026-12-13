import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { brandingRequestSchema } from "@/schemas/http-requests";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { updateOrganizationBrandingForUser } from "@/server/organization-settings";

export const PATCH = withWorkspaceRequest(async function PATCH(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "settings" });
    const body = await readJsonBody(request, brandingRequestSchema);

    const saved = await updateOrganizationBrandingForUser(userId, {
      logoUrl: typeof body.logoUrl === "string" ? body.logoUrl || null : undefined,
      brandColor: typeof body.brandColor === "string" ? body.brandColor || null : undefined,
    });

    // Invalidate the full layout so the sidebar re-fetches the new logo/color
    revalidatePath("/", "layout");

    return NextResponse.json({ ok: true, logoUrl: saved.logoUrl, brandColor: saved.brandColor });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
