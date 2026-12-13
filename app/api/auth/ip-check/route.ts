import { NextResponse } from "next/server";

/** Retired: IP policy is enforced before session creation and on protected requests. */
export function GET() {
  return NextResponse.json(
    { error: "This endpoint has been retired. Workspace access is verified during sign-in." },
    { status: 410, headers: { "Cache-Control": "no-store" } },
  );
}
