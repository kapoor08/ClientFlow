import { withV1RateLimitHeaders } from "@/server/api/v1-rate-limit";
import { tenantWhere } from "@/server/db/tenant-scope";
import { NextRequest, NextResponse } from "next/server";
import { desc, isNull } from "drizzle-orm";
import { z } from "zod";
import { dbForTenant } from "@/server/db/tenant-db";
import { clients } from "@/db/schema";
import { ApiError, apiErrorResponse } from "@/server/api/helpers";
import { parseV1Pagination, requireV1Auth } from "@/server/api/v1";
import { withIdempotency } from "@/server/api/v1-with-idempotency";
import { V1_CREATE_OPERATIONS } from "@/server/api/idempotency-fingerprint";
import { createClientV1 } from "@/server/api/v1-mutations";
import { createClientCommandSchema } from "@/schemas/creation-commands";
import type { ClientStatus } from "@/shared/contracts/clients";
import { toClientSummaryDto } from "@/server/clients/transport";

export const dynamic = "force-dynamic";

const createSchema = z.object(createClientCommandSchema.shape);

export const GET = withV1RateLimitHeaders(async function GET(request: NextRequest) {
  try {
    const { organizationId } = await requireV1Auth(request);
    const db = dbForTenant(organizationId);
    const { limit, offset } = parseV1Pagination(request.nextUrl.searchParams);

    const rows = await db
      .select({
        id: clients.id,
        name: clients.name,
        company: clients.company,
        contactName: clients.contactName,
        contactEmail: clients.contactEmail,
        contactPhone: clients.contactPhone,
        status: clients.status,
        createdAt: clients.createdAt,
        updatedAt: clients.updatedAt,
      })
      .from(clients)
      .where(tenantWhere(clients, organizationId, isNull(clients.deletedAt)))
      .orderBy(desc(clients.createdAt), desc(clients.id))
      .limit(limit)
      .offset(offset);

    return NextResponse.json({
      data: rows.map((row) => toClientSummaryDto({ ...row, status: row.status as ClientStatus })),
      limit,
      offset,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
});

export const POST = withV1RateLimitHeaders(async function POST(request: NextRequest) {
  try {
    const { organizationId } = await requireV1Auth(request);
    const rawBody = await request.text();
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      throw new ApiError("Invalid JSON body.", 400);
    }
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(parsed.error.issues[0]?.message ?? "Invalid request body.", 422);
    }

    return await withIdempotency(
      request,
      organizationId,
      rawBody,
      async (execution) => {
        const result = await createClientV1(organizationId, parsed.data, execution);
        return { status: 201, body: result };
      },
      V1_CREATE_OPERATIONS.clients,
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
});
