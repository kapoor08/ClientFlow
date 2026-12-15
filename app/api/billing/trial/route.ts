import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { apiErrorResponse } from "@/server/api/helpers";
import { NextResponse } from "next/server";
import { getServerSession } from "@/server/auth/session";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { startInitialTrial } from "@/server/subscription/recovery";

export const POST = withWorkspaceRequest(async function POST() {
  try {
    const session = await getServerSession({ action: "billing" });
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const context = await getOrganizationSettingsContextForUser(session.user.id);
    if (!context) {
      return NextResponse.json({ error: "No organization found" }, { status: 403 });
    }

    if (!context.canManageSettings)
      return NextResponse.json(
        { error: "Workspace administrators manage billing recovery." },
        { status: 403 },
      );
    return NextResponse.json(await startInitialTrial(context.organizationId), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
