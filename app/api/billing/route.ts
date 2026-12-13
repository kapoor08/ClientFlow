import { withWorkspaceRequest } from "@/server/auth/workspace-scope";
import { NextResponse } from "next/server";
import { getBillingContextForUser } from "@/server/billing";
import { requireAuth, apiErrorResponse, ApiError } from "@/server/api/helpers";
import { billingSearchParamsCache } from "@/core/billing/searchParams";
import { parsePagePagination } from "@/schemas/pagination";
import { billingHistoryFiltersSchema } from "@/schemas/billing-history";

export const GET = withWorkspaceRequest(async function GET(request: Request) {
  try {
    const { userId } = await requireAuth({ action: "billing" });
    const { searchParams } = new URL(request.url);
    for (const key of ["dateFrom", "dateTo", "status"])
      if (searchParams.getAll(key).length > 1)
        throw new ApiError(`Duplicate ${key} parameter.`, 422);
    const { dateFrom, dateTo, status } = billingSearchParamsCache.parse(
      Object.fromEntries(searchParams.entries()),
    );

    const filters = billingHistoryFiltersSchema.parse({
      dateFrom: dateFrom ? new Date(dateFrom) : undefined,
      dateTo: dateTo ? new Date(dateTo) : undefined,
      status: status || undefined,
    });
    const result = await getBillingContextForUser(userId, {
      ...filters,
      ...parsePagePagination(searchParams),
    });
    if (!result) throw new ApiError("No active organization found.", 403);

    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiErrorResponse(error);
  }
});
