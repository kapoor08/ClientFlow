import { apiErrorResponse } from "@/server/api/helpers";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { guardAdmin } from "@/server/auth/admin-guard";
import { revokeApiKey, deleteApiKey } from "@/server/admin/api-keys";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await guardAdmin();
    if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const { id } = await params;
    const { action } = (await readJsonBody(req)) as { action: string };
    if (action === "revoke") await revokeApiKey(id, admin.user.id);
    else return NextResponse.json({ error: "Invalid action" }, { status: 422 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await guardAdmin();
    if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const { id } = await params;
    await deleteApiKey(id, admin.user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
