import { withV1RateLimitHeaders } from "@/server/api/v1-rate-limit";
import { tenantWhere } from "@/server/db/tenant-scope";
import { readBoundedText } from "@/server/api/request";
import { MAX_TASK_MUTATION_BYTES } from "@/config/mutation-limits";
import { taskDescriptionSchema, taskTagsSchema } from "@/schemas/task-mutations";
import { NextRequest, NextResponse } from "next/server";
import { desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { dbForTenant } from "@/server/db/tenant-db";
import { tasks } from "@/db/schema";
import { ApiError, apiErrorResponse } from "@/server/api/helpers";
import { parseV1Pagination, requireV1Auth } from "@/server/api/v1";
import { withIdempotency } from "@/server/api/v1-with-idempotency";
import { V1_CREATE_OPERATIONS } from "@/server/api/idempotency-fingerprint";
import { createTaskV1 } from "@/server/api/v1-mutations";
import { createTaskCommandSchema } from "@/schemas/creation-commands";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  title: createTaskCommandSchema.shape.title,
  projectId: z.string().min(1),
  description: taskDescriptionSchema.nullish(),
  status: createTaskCommandSchema.shape.status,
  priority: createTaskCommandSchema.shape.priority,
  assigneeUserId: z.string().nullish(),
  dueDate: z.string().nullish(),
  estimateMinutes: createTaskCommandSchema.shape.estimateMinutes,
  tags: taskTagsSchema.optional(),
});

export const GET = withV1RateLimitHeaders(async function GET(request: NextRequest) {
  try {
    const { organizationId } = await requireV1Auth(request);
    const db = dbForTenant(organizationId);
    const { limit, offset } = parseV1Pagination(request.nextUrl.searchParams);
    const projectId = request.nextUrl.searchParams.get("projectId");
    const status = request.nextUrl.searchParams.get("status");

    const rows = await db
      .select({
        id: tasks.id,
        projectId: tasks.projectId,
        title: tasks.title,
        description: tasks.description,
        status: tasks.status,
        priority: tasks.priority,
        assigneeUserId: tasks.assigneeUserId,
        assigneeUserIds: sql<string[]>`ARRAY(select a.user_id from task_assignees a
          where a.task_id=${tasks.id} order by (a.user_id=${tasks.assigneeUserId}) desc,a.created_at,a.user_id)`,
        dueDate: tasks.dueDate,
        completedAt: tasks.completedAt,
        estimateMinutes: tasks.estimateMinutes,
        actualMinutes: tasks.actualMinutes,
        refNumber: tasks.refNumber,
        tags: tasks.tags,
        createdAt: tasks.createdAt,
        updatedAt: tasks.updatedAt,
      })
      .from(tasks)
      .where(
        tenantWhere(
          tasks,
          organizationId,
          isNull(tasks.deletedAt),
          projectId ? eq(tasks.projectId, projectId) : undefined,
          status ? eq(tasks.status, status) : undefined,
        ),
      )
      .orderBy(desc(tasks.createdAt), desc(tasks.id))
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
    const rawBody = await readBoundedText(request, MAX_TASK_MUTATION_BYTES);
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
        const result = await createTaskV1(organizationId, parsed.data, execution);
        return { status: 201, body: result };
      },
      V1_CREATE_OPERATIONS.tasks,
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
});
