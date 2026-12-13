import { withV1RateLimitHeaders } from "@/server/api/v1-rate-limit";
import { tenantWhere } from "@/server/db/tenant-scope";
import { NextRequest, NextResponse } from "next/server";
import { desc, isNull } from "drizzle-orm";
import { z } from "zod";
import { dbForTenant } from "@/server/db/tenant-db";
import { projects } from "@/db/schema";
import { ApiError, apiErrorResponse } from "@/server/api/helpers";
import { parseV1Pagination, requireV1Auth } from "@/server/api/v1";
import { withIdempotency } from "@/server/api/v1-with-idempotency";
import { V1_CREATE_OPERATIONS } from "@/server/api/idempotency-fingerprint";
import { createProjectV1 } from "@/server/api/v1-mutations";
import { createProjectCommandSchema } from "@/schemas/creation-commands";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: createProjectCommandSchema.shape.name,
  clientId: createProjectCommandSchema.shape.clientId,
  description: createProjectCommandSchema.shape.description,
  status: createProjectCommandSchema.shape.status,
  priority: createProjectCommandSchema.shape.priority,
  startDate: z.string().nullish(),
  dueDate: z.string().nullish(),
  budgetType: createProjectCommandSchema.shape.budgetType,
  budgetCents: createProjectCommandSchema.shape.budgetCents,
});

export const GET = withV1RateLimitHeaders(async function GET(request: NextRequest) {
  try {
    const { organizationId } = await requireV1Auth(request);
    const db = dbForTenant(organizationId);
    const { limit, offset } = parseV1Pagination(request.nextUrl.searchParams);

    const rows = await db
      .select({
        id: projects.id,
        clientId: projects.clientId,
        name: projects.name,
        description: projects.description,
        status: projects.status,
        priority: projects.priority,
        startDate: projects.startDate,
        dueDate: projects.dueDate,
        completedAt: projects.completedAt,
        budgetType: projects.budgetType,
        budgetCents: projects.budgetCents,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
      })
      .from(projects)
      .where(tenantWhere(projects, organizationId, isNull(projects.deletedAt)))
      .orderBy(desc(projects.createdAt), desc(projects.id))
      .limit(limit)
      .offset(offset);

    return NextResponse.json({ data: rows, limit, offset });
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
        const result = await createProjectV1(organizationId, parsed.data, execution);
        return { status: 201, body: result };
      },
      V1_CREATE_OPERATIONS.projects,
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
});
