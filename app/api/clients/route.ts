import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { parsePagePagination } from "@/schemas/pagination";
import { readJsonBody } from "@/server/api/request";
import { NextRequest, NextResponse } from "next/server";
import { listClientsForUser, createClientForUser } from "@/server/clients";
import { toClientListResponse } from "@/server/clients/transport";
import { clientFormSchema } from "@/schemas/clients";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";

export const GET = withWorkspaceRequest(async function GET(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "clients" });
    const { searchParams } = request.nextUrl;

    const query = searchParams.get("q") ?? "";
    const { page, pageSize } = parsePagePagination(searchParams);
    const sort = searchParams.get("sort") ?? "";
    const order = searchParams.get("order") === "asc" ? "asc" : ("desc" as const);

    const result = await listClientsForUser(userId, {
      query,
      page,
      pageSize,
      sort,
      order,
    });

    return NextResponse.json(toClientListResponse(result));
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = withWorkspaceRequest(async function POST(request: NextRequest) {
  try {
    const { userId } = await requireAuth({ feature: "clients" });

    const body = await readJsonBody(request);
    const parsed = clientFormSchema.safeParse(body);

    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message ?? "Invalid request body.";
      throw new ApiError(firstError, 422);
    }

    const result = await createClientForUser(userId, parsed.data);

    return NextResponse.json({ clientId: result.clientId }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
