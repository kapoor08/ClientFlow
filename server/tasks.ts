import { dbForTenant } from "@/server/db/tenant-db";
import { tenantWhere, tenantRecordWhere } from "@/server/db/tenant-scope";
import { createTaskCommand } from "@/server/commands/create";
import { issueCommandActor } from "@/server/commands/actor";
import { boundedPaginationOptions } from "@/schemas/pagination";
import { DomainError } from "@/server/domain-errors";
import "server-only";
import { commitTenantMutation, commitTenantBatch } from "@/server/outbox/commit";
import { asc, count, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { tasks, projects, taskBoardColumns, timeEntries } from "@/db/schema";
import { user } from "@/db/auth-schema";

import { getAuthorizedTaskContext, taskProjectScope } from "@/server/auth/task-access";
import {
  validateTaskAssignees,
  validateTaskReferences,
  TaskReferenceError,
} from "@/server/tasks/relationships";
import { TaskNotFoundError, databaseTaskAssignmentError } from "@/server/tasks/errors";
import type { ModulePermissions } from "@/config/role-permissions";
import {
  DEFAULT_PAGE_SIZE,
  buildPaginationMeta,
  paginationOffset,
  type PaginationMeta,
} from "@/utils/pagination";
import type { TaskFormValues } from "@/schemas/tasks";
import { assertTaskInputBounds } from "@/server/tasks/input-bounds";
import { taskReorderSchema } from "@/schemas/task-reorder";
import { databaseTaskOrderError } from "@/server/tasks/order-errors";
import {
  normalizeTaskAssignments,
  taskAssignmentReplacement,
  taskPrimaryReplacement,
} from "@/server/tasks/assignment-write";
export type TaskListItem = {
  id: string;
  title: string;
  projectId: string;
  projectName: string | null;
  status: string;
  priority: string | null;
  assigneeUserId: string | null;
  assigneeName: string | null;
  assignees: {
    userId: string;
    name: string | null;
  }[];
  dueDate: Date | null;
  estimateMinutes: number | null;
  estimateSetAt: Date | null;
  commentCount: number;
  attachmentCount: number;
  createdAt: Date;
  columnId: string | null;
  position: number;
  refNumber: string | null;
  tags: string[];
};
type ListTasksOptions = {
  assigneeUserIds?: string[];
  q?: string;
  status?: string;
  priority?: string;
  projectId?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  order?: "asc" | "desc";
};
export async function listTasksForUser(
  userId: string,
  options: ListTasksOptions = {},
): Promise<{
  tasks: TaskListItem[];
  access: ModulePermissions;
  pagination: PaginationMeta;
} | null> {
  const context = await getAuthorizedTaskContext(userId, "read");
  if (!context) return null;
  options = boundedPaginationOptions(options, DEFAULT_PAGE_SIZE);
  const {
    q = "",
    status,
    priority,
    projectId,
    page = 1,
    pageSize = DEFAULT_PAGE_SIZE,
    order = "desc",
  } = options;
  const trimmed = q.trim();
  const whereClause = tenantWhere(
    tasks,
    context.organizationId,
    taskProjectScope(context.organizationId),
    isNull(tasks.deletedAt),
    isNull(tasks.parentTaskId),
    trimmed
      ? or(ilike(tasks.title, `%${trimmed}%`), ilike(projects.name, `%${trimmed}%`))
      : undefined,
    status ? eq(tasks.status, status) : undefined,
    priority ? eq(tasks.priority, priority) : undefined,
    projectId ? eq(tasks.projectId, projectId) : undefined,
    options.assigneeUserIds?.length
      ? sql`exists (select 1 from task_assignees filter_assignee
      where filter_assignee.task_id=${tasks.id} and ${inArray(sql`filter_assignee.user_id`, options.assigneeUserIds)})`
      : undefined,
  );
  const orderBy = order === "asc" ? asc(tasks.createdAt) : desc(tasks.createdAt);
  // Bound enrichment to the returned page: OFFSET must not execute correlated
  // comment/attachment/assignee lookups for every discarded task.
  const tenantDb = dbForTenant(context.organizationId);
  const pageIds = tenantDb
    .select({ id: tasks.id })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .where(whereClause)
    .orderBy(asc(tasks.position), orderBy, asc(tasks.id))
    .limit(pageSize)
    .offset(paginationOffset(page, pageSize));
  const [totalResult, rows] = await Promise.all([
    tenantDb
      .select({ total: count(tasks.id) })
      .from(tasks)
      .leftJoin(projects, eq(tasks.projectId, projects.id))
      .where(whereClause),
    tenantDb
      .select({
        id: tasks.id,
        title: tasks.title,
        projectId: tasks.projectId,
        projectName: projects.name,
        status: tasks.status,
        priority: tasks.priority,
        assigneeUserId: tasks.assigneeUserId,
        assigneeName: user.name,
        dueDate: tasks.dueDate,
        estimateMinutes: tasks.estimateMinutes,
        estimateSetAt: tasks.estimateSetAt,
        commentCount: sql<number>`(SELECT COUNT(*) FROM task_comments WHERE task_id = ${tasks.id} AND organization_id = ${tasks.organizationId} AND deleted_at IS NULL)`,
        attachmentCount: sql<number>`(SELECT COUNT(*) FROM task_attachments WHERE task_id = ${tasks.id} AND organization_id = ${tasks.organizationId})`,
        assignees: sql<
          {
            userId: string;
            name: string | null;
          }[]
        >`(
          SELECT COALESCE(
            json_agg(json_build_object('userId', ta.user_id, 'name', u.name) ORDER BY (ta.user_id = ${tasks.assigneeUserId}) DESC, ta.created_at, ta.user_id),
            '[]'::json
          )
          FROM task_assignees ta
          JOIN "user" u ON u.id = ta.user_id
          WHERE ta.task_id = ${tasks.id}
        )`,
        createdAt: tasks.createdAt,
        columnId: tasks.columnId,
        position: tasks.position,
        refNumber: tasks.refNumber,
        tags: tasks.tags,
      })
      .from(tasks)
      .leftJoin(projects, eq(tasks.projectId, projects.id))
      .leftJoin(user, eq(tasks.assigneeUserId, user.id))
      .where(tenantWhere(tasks, context.organizationId, inArray(tasks.id, pageIds)))
      .orderBy(asc(tasks.position), orderBy, asc(tasks.id))
      .limit(pageSize),
  ]);
  return {
    access: context.taskPermissions,
    tasks: rows.map((r) => ({
      ...r,
      commentCount: Number(r.commentCount),
      attachmentCount: Number(r.attachmentCount),
      position: r.position ?? 0,
    })),
    pagination: buildPaginationMeta(totalResult[0]?.total ?? 0, page, pageSize),
  };
}
export async function createTaskForUser(
  userId: string,
  input: TaskFormValues,
): Promise<{
  taskId: string;
}> {
  const context = await getAuthorizedTaskContext(userId, "create");
  if (!context) throw DomainError.forbidden("No active organization found.");
  const actor = issueCommandActor(
    { kind: "session", userId, organizationId: context.organizationId },
    ["tasks:create", "tasks:assign-many"],
  );
  return createTaskCommand(actor, {
    title: input.title,
    projectId: input.projectId,
    description: input.description,
    status: input.status,
    priority: input.priority,
    assigneeUserId: input.assigneeUserId,
    assigneeUserIds: input.assigneeUserIds,
    dueDate: input.dueDate,
    estimateMinutes: input.estimateMinutes,
    columnId: input.columnId,
    parentTaskId: input.parentTaskId,
    tags: input.tags,
  });
}
export async function updateTaskForUser(
  userId: string,
  taskId: string,
  input: TaskFormValues,
): Promise<{
  taskId: string;
}> {
  const context = await getAuthorizedTaskContext(userId, "edit");
  if (!context) throw DomainError.forbidden("No active organization found.");
  assertTaskInputBounds(input);
  // ─── Fetch existing values for diff ───────────────────────────────────────
  const assigneeUser = alias(user, "old_assignee");
  const tenantDb = dbForTenant(context.organizationId);
  const [existing] = await tenantDb
    .select({
      id: tasks.id,
      projectId: tasks.projectId,
      parentTaskId: tasks.parentTaskId,
      title: tasks.title,
      status: tasks.status,
      priority: tasks.priority,
      assigneeUserId: tasks.assigneeUserId,
      assigneeName: assigneeUser.name,
      dueDate: tasks.dueDate,
      columnId: tasks.columnId,
      columnName: taskBoardColumns.name,
      estimateMinutes: tasks.estimateMinutes,
      description: tasks.description,
      tags: tasks.tags,
      refNumber: tasks.refNumber,
    })
    .from(tasks)
    .leftJoin(assigneeUser, eq(tasks.assigneeUserId, assigneeUser.id))
    .leftJoin(
      taskBoardColumns,
      tenantWhere(
        taskBoardColumns,
        context.organizationId,
        eq(tasks.columnId, taskBoardColumns.id),
      ),
    )
    .where(
      tenantRecordWhere(
        tasks,
        context.organizationId,
        taskId,
        taskProjectScope(context.organizationId),
        isNull(tasks.deletedAt),
      ),
    )
    .limit(1);
  if (!existing) throw DomainError.notFound("Task not found.");
  if (input.parentTaskId !== undefined && input.parentTaskId !== existing.parentTaskId) {
    throw new TaskReferenceError("parentTaskId", "Changing a task's parent is not supported.");
  }
  input = normalizeTaskAssignments(input);
  if (input.assigneeUserIds !== undefined)
    await validateTaskAssignees(context.organizationId, input.assigneeUserIds);
  await validateTaskReferences({
    ...input,
    organizationId: context.organizationId,
    taskId,
    parentTaskId: existing.parentTaskId,
  });
  if (input.projectId !== existing.projectId) {
    const [child] = await tenantDb
      .select({ id: tasks.id })
      .from(tasks)
      .where(tenantWhere(tasks, context.organizationId, eq(tasks.parentTaskId, taskId)))
      .limit(1);
    if (child)
      throw new TaskReferenceError(
        "projectId",
        "A task with subtasks cannot move to another project.",
      );
    const [loggedTime] = await tenantDb
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(tenantWhere(timeEntries, context.organizationId, eq(timeEntries.taskId, taskId)))
      .limit(1);
    if (loggedTime)
      throw new TaskReferenceError(
        "projectId",
        "A task with logged time cannot move to another project.",
      );
  }
  // ─── Perform update ────────────────────────────────────────────────────────
  const estimateChanged = (existing.estimateMinutes ?? null) !== (input.estimateMinutes ?? null);
  const update = tenantDb
    .update(tasks)
    .set({
      projectId: input.projectId,
      title: input.title.trim(),
      description: input.description?.trim() || null,
      status: input.status,
      priority: input.priority,
      assigneeUserId: undefined,
      dueDate: input.dueDate,
      estimateMinutes: input.estimateMinutes,
      estimateSetAt: estimateChanged ? (input.estimateMinutes ? new Date() : null) : undefined,
      columnId: input.columnId ?? null,
      tags: input.tags ?? [],
      completedAt: input.status === "done" ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(
      tenantRecordWhere(
        tasks,
        context.organizationId,
        taskId,
        taskProjectScope(context.organizationId),
        isNull(tasks.deletedAt),
      ),
    );
  if (input.assigneeUserIds !== undefined || input.assigneeUserId !== undefined) {
    const assignment =
      input.assigneeUserIds !== undefined
        ? taskAssignmentReplacement(context.organizationId, taskId, userId, input.assigneeUserIds)
        : taskPrimaryReplacement(context.organizationId, taskId, userId, input.assigneeUserId!);
    try {
      await commitTenantBatch(context.organizationId, userId, [update, assignment]);
    } catch (error) {
      throw databaseTaskAssignmentError(error) ?? error;
    }
  } else await commitTenantMutation(context.organizationId, userId, update);
  return { taskId };
}
export async function deleteTaskForUser(userId: string, taskId: string): Promise<void> {
  const context = await getAuthorizedTaskContext(userId, "delete");
  if (!context) throw DomainError.forbidden("No active organization found.");
  const tenantDb = dbForTenant(context.organizationId);
  const [existing] = await tenantDb
    .select({
      id: tasks.id,
      title: tasks.title,
      refNumber: tasks.refNumber,
      projectId: tasks.projectId,
    })
    .from(tasks)
    .where(
      tenantRecordWhere(
        tasks,
        context.organizationId,
        taskId,
        taskProjectScope(context.organizationId),
        isNull(tasks.deletedAt),
      ),
    )
    .limit(1);
  if (!existing) throw DomainError.notFound("Task not found.");
  await commitTenantMutation(
    context.organizationId,
    userId,
    tenantDb
      .update(tasks)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(tenantRecordWhere(tasks, context.organizationId, taskId)),
  );
}
export async function reorderTasksInColumnForUser(
  userId: string,
  columnId: string,
  orderedIds: string[],
  expectedIds: string[],
): Promise<void> {
  const context = await getAuthorizedTaskContext(userId, "edit");
  if (!context) throw DomainError.forbidden("No active organization found.");
  const parsed = taskReorderSchema.safeParse({ columnId, orderedIds, expectedIds });
  if (!parsed.success)
    throw new TaskReferenceError(
      "orderedIds",
      parsed.error.issues[0]?.message ?? "Invalid task order.",
    );
  const tenantDb = dbForTenant(context.organizationId);
  try {
    await tenantDb.execute(sql`select clientflow_reorder_tasks(${context.organizationId},${columnId},
      ARRAY(select jsonb_array_elements_text(${JSON.stringify(orderedIds)}::jsonb)),
      ARRAY(select jsonb_array_elements_text(${JSON.stringify(expectedIds)}::jsonb)))`);
  } catch (error) {
    throw databaseTaskOrderError(error) ?? error;
  }
}
export async function moveTaskColumnForUser(
  userId: string,
  taskId: string,
  columnId: string | null,
): Promise<void> {
  const context = await getAuthorizedTaskContext(userId, "edit");
  if (!context) throw DomainError.forbidden("No active organization found.");
  if (columnId !== null && (typeof columnId !== "string" || !columnId.trim()))
    throw new TaskReferenceError("columnId", "Select a valid column or explicitly use null.");
  const tenantDb = dbForTenant(context.organizationId);
  const [existing] = await tenantDb
    .select({
      id: tasks.id,
      title: tasks.title,
      refNumber: tasks.refNumber,
      projectId: tasks.projectId,
      assigneeUserId: tasks.assigneeUserId,
      priority: tasks.priority,
      status: tasks.status,
      dueDate: tasks.dueDate,
      columnId: tasks.columnId,
      columnName: taskBoardColumns.name,
    })
    .from(tasks)
    .leftJoin(
      taskBoardColumns,
      tenantWhere(
        taskBoardColumns,
        context.organizationId,
        eq(tasks.columnId, taskBoardColumns.id),
      ),
    )
    .where(
      tenantRecordWhere(
        tasks,
        context.organizationId,
        taskId,
        taskProjectScope(context.organizationId),
        isNull(tasks.deletedAt),
      ),
    )
    .limit(1);
  if (!existing) throw new TaskNotFoundError();
  // Resolve the target column's type to derive the new status
  const COLUMN_TYPE_TO_STATUS: Record<string, string> = {
    todo: "todo",
    in_progress: "in_progress",
    testing_qa: "review",
    completed: "done",
  };
  let newStatus: string | null = null;
  if (columnId !== null) {
    const [targetCol] = await tenantDb
      .select({ name: taskBoardColumns.name, columnType: taskBoardColumns.columnType })
      .from(taskBoardColumns)
      .where(tenantRecordWhere(taskBoardColumns, context.organizationId, columnId))
      .limit(1);
    if (!targetCol)
      throw new TaskReferenceError("columnId", "Column is unavailable in this workspace.");
    newStatus = targetCol.columnType ? (COLUMN_TYPE_TO_STATUS[targetCol.columnType] ?? null) : null;
  }
  const [updated] = await commitTenantMutation(
    context.organizationId,
    userId,
    tenantDb
      .update(tasks)
      .set({
        columnId,
        ...(newStatus
          ? { status: newStatus, completedAt: newStatus === "done" ? new Date() : null }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        tenantRecordWhere(
          tasks,
          context.organizationId,
          taskId,
          isNull(tasks.deletedAt),
          taskProjectScope(context.organizationId),
        ),
      )
      .returning({ id: tasks.id }),
  );
  if (!updated) throw new TaskNotFoundError();
}
