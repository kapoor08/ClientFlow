import { NextRequest, NextResponse } from "next/server";
import { getSsoContextBySlug } from "@/server/security/sso";
import { UnsupportedSsoProtocolError } from "@/schemas/sso";

/**
 * Advisory availability check for an explicitly selected workspace.
 * Email-only requests cannot infer tenants from unverified domains.
 * Actual workspace policy is enforced by the organization access boundary.
 */
export async function GET(request: NextRequest) {
  const org = request.nextUrl.searchParams.get("org")?.trim();
  const headers = { "Cache-Control": "no-store" };
  if (!org) {
    return NextResponse.json({ ssoRequired: false, organizationRequired: true }, { headers });
  }

  try {
    const ctx = await getSsoContextBySlug(org);
    return NextResponse.json(
      { ssoRequired: ctx !== null, organizationRequired: false },
      { headers },
    );
  } catch (error) {
    if (error instanceof UnsupportedSsoProtocolError)
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 422, headers },
      );
    return NextResponse.json(
      { error: "SSO availability could not be checked." },
      { status: 503, headers },
    );
  }
}
