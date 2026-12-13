import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { readJsonBody } from "@/server/api/request";
import { NextResponse } from "next/server";
import { requireAuth, apiErrorResponse } from "@/server/api/helpers";
import { listInvoicesForUser, createInvoiceForUser } from "@/server/invoices";
import { parseInvoiceListQuery } from "@/schemas/invoice-list";
import { toInvoiceListResponse } from "@/server/invoices/transport";

export const GET = withWorkspaceRequest(async function GET(request: Request) {
  try {
    const { userId } = await requireAuth({ feature: "invoices" });
    const options = parseInvoiceListQuery(new URL(request.url).searchParams);
    const data = await listInvoicesForUser(userId, options);
    return NextResponse.json(toInvoiceListResponse(data, options), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
});

export const POST = withWorkspaceRequest(async function POST(request: Request) {
  try {
    const { userId } = await requireAuth({ feature: "invoices" });
    const body: unknown = await readJsonBody(request);

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid invoice input." }, { status: 422 });
    }

    const result = await createInvoiceForUser(userId, body);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
});
