import { apiErrorResponse } from "@/server/api/helpers";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { guardAdmin } from "@/server/auth/admin-guard";
import {
  upsertFlagOverride,
  deleteFlagOverride,
  listOverridesForFlag,
} from "@/server/admin/feature-flags";
import { FEATURE_FLAG_KEYS, type FeatureFlagKey } from "@/lib/feature-flags";

function assertKey(key: string): FeatureFlagKey | null {
  return FEATURE_FLAG_KEYS.includes(key as FeatureFlagKey) ? (key as FeatureFlagKey) : null;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  try {
    const admin = await guardAdmin();
    if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { key } = await params;
    const flagKey = assertKey(key);
    if (!flagKey) return NextResponse.json({ error: "Unknown flag key" }, { status: 404 });

    const data = await listOverridesForFlag(flagKey);
    return NextResponse.json({ data });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  try {
    const admin = await guardAdmin();
    if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { key } = await params;
    const flagKey = assertKey(key);
    if (!flagKey) return NextResponse.json({ error: "Unknown flag key" }, { status: 404 });

    const body = (await readJsonBody(req)) as {
      organizationId?: string;
      enabled?: boolean;
    } | null;

    if (
      !body ||
      typeof body.enabled !== "boolean" ||
      typeof body.organizationId !== "string" ||
      body.organizationId.length === 0
    ) {
      return NextResponse.json({ error: "Invalid body" }, { status: 422 });
    }

    await upsertFlagOverride(flagKey, body.organizationId, body.enabled, admin.user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  try {
    const admin = await guardAdmin();
    if (!admin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { key } = await params;
    const flagKey = assertKey(key);
    if (!flagKey) return NextResponse.json({ error: "Unknown flag key" }, { status: 404 });

    const url = new URL(req.url);
    const organizationId = url.searchParams.get("organizationId");
    if (!organizationId) {
      return NextResponse.json({ error: "Missing organizationId" }, { status: 422 });
    }

    await deleteFlagOverride(flagKey, organizationId, admin.user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
