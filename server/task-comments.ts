import { dbForTenant } from "@/server/db/tenant-db";
import { historyWindow } from "@/server/db/history-pagination";
import type { HistoryOptions, HistoryPage } from "@/schemas/history-pagination";
import { DomainError } from "@/server/domain-errors";
import "server-only";
import { commitTenantMutation } from "@/server/outbox/commit";
import type { ModuleAction } from "@/server/auth/module-action";
import { ModulePermissionDeniedError } from "@/server/auth/module-action";
import { and, eq, isNull } from "drizzle-orm";
import { tasks, taskComments, taskAuditLogs } from "@/db/schema";
import { user } from "@/db/auth-schema";

import { getAuthorizedTaskContext, taskProjectScope } from "@/server/auth/task-access";
import { enforceCommentLimit } from "@/server/subscription/plan-enforcement";
import { sanitizeCommentHtml } from "@/server/security/comment-html";
import { commentBodySchema } from "@/schemas/task-mutations";
import { MAX_COMMENT_MENTIONS } from "@/config/mutation-limits";
function commentForWrite(body: string) {
  const sanitized = commentBodySchema.parse(sanitizeCommentHtml(commentBodySchema.parse(body)));
  const mentioned = new Set([...sanitized.matchAll(/data-id="([^"]+)"/g)].map((match) => match[1]));
  if (mentioned.size > MAX_COMMENT_MENTIONS)
    throw DomainError.validation(`Mention at most ${MAX_COMMENT_MENTIONS} people in one comment.`);
  return sanitized;
}
export type TaskComment = {
  id: string;
  body: string;
  authorUserId: string;
  authorName: string | null;
  createdAt: Date;
  updatedAt: Date;
};
export type TaskActivityEntry = {
  id: string;
  action: string;
  actorUserId: string | null;
  actorName: string | null;
  newValues: Record<string, unknown> | null;
  oldValues: Record<string, unknown> | null;
  createdAt: Date;
};
async function verifyTaskAccess(
  userId: string,
  taskId: string,
  action: ModuleAction,
): Promise<{
  organizationId: string;
  assigneeUserId: string | null;
  title: string;
  projectId: string | null;
  refNumber: string | null;
  priority: string | null;
  status: string;
  dueDate: Date | null;
} | null> {
  const context = await getAuthorizedTaskContext(userId, action);
  if (!context) return null;
  const tenantDb = dbForTenant(context.organizationId);
  const [task] = await tenantDb
    .select({
      id: tasks.id,
      assigneeUserId: tasks.assigneeUserId,
      title: tasks.title,
      projectId: tasks.projectId,
      refNumber: tasks.refNumber,
      priority: tasks.priority,
      status: tasks.status,
      dueDate: tasks.dueDate,
    })
    .from(tasks)
    .where(
      and(
        eq(tasks.id, taskId),
        eq(tasks.organizationId, context.organizationId),
        taskProjectScope(context.organizationId),
        isNull(tasks.deletedAt),
      ),
    )
    .limit(1);
  if (!task) return null;
  return {
    organizationId: context.organizationId,
    assigneeUserId: task.assigneeUserId,
    title: task.title,
    projectId: task.projectId ?? null,
    refNumber: task.refNumber ?? null,
    priority: task.priority ?? null,
    status: task.status,
    dueDate: task.dueDate ?? null,
  };
}
/** Compatibility adapter: returns only the newest bounded window. */
export async function listTaskComments(
  userId: string,
  taskId: string,
): Promise<TaskComment[] | null> {
  return (await listTaskCommentsPage(userId, taskId))?.items ?? null;
}
export async function listTaskCommentsPage(
  userId: string,
  taskId: string,
  options: HistoryOptions = {},
): Promise<HistoryPage<TaskComment> | null> {
  const access = await verifyTaskAccess(userId, taskId, "read");
  if (!access) return null;
  const window = historyWindow(
    ["listTaskComments", access.organizationId, taskId],
    { at: taskComments.createdAt, id: taskComments.id, createdAt: taskComments.createdAt },
    options,
  );
  const tenantDb = dbForTenant(access.organizationId);
  const rows = await tenantDb
    .select({
      id: taskComments.id,
      body: taskComments.body,
      authorUserId: taskComments.authorUserId,
      authorName: user.name,
      createdAt: taskComments.createdAt,
      updatedAt: taskComments.updatedAt,
      ...window.fields,
    })
    .from(taskComments)
    .leftJoin(user, eq(taskComments.authorUserId, user.id))
    .where(
      and(
        eq(taskComments.taskId, taskId),
        eq(taskComments.organizationId, access.organizationId),
        window.where,
        isNull(taskComments.deletedAt),
      ),
    )
    .orderBy(...window.orderBy)
    .limit(window.limit);
  // Sanitize on read as well: comments saved before this policy may be unsafe.
  const page = window.page(rows);
  return {
    ...page,
    items: page.items.reverse().map((r) => ({
      ...r,
      body: sanitizeCommentHtml(r.body),
      authorName: r.authorName ?? null,
    })),
  };
}
export async function createTaskComment(
  userId: string,
  taskId: string,
  body: string,
): Promise<{
  commentId: string;
}> {
  body = commentForWrite(body);
  const access = await verifyTaskAccess(userId, taskId, "edit");
  if (!access) throw DomainError.notFound("Task not found.");
  await enforceCommentLimit(access.organizationId);
  const commentId = crypto.randomUUID();
  const tenantDb = dbForTenant(access.organizationId);
  await commitTenantMutation(
    access.organizationId,
    userId,
    tenantDb.insert(taskComments).values({
      id: commentId,
      organizationId: access.organizationId,
      taskId,
      authorUserId: userId,
      body,
    }),
  );
  return { commentId };
}
export async function updateTaskComment(
  userId: string,
  taskId: string,
  commentId: string,
  body: string,
): Promise<void> {
  body = commentForWrite(body);
  const access = await verifyTaskAccess(userId, taskId, "edit");
  if (!access) throw DomainError.notFound("Task not found.");
  const tenantDb = dbForTenant(access.organizationId);
  const [comment] = await tenantDb
    .select({ authorUserId: taskComments.authorUserId })
    .from(taskComments)
    .where(
      and(
        eq(taskComments.id, commentId),
        eq(taskComments.taskId, taskId),
        eq(taskComments.organizationId, access.organizationId),
        isNull(taskComments.deletedAt),
      ),
    )
    .limit(1);
  if (!comment) throw DomainError.notFound("Comment not found.");
  if (comment.authorUserId !== userId) throw new ModulePermissionDeniedError("tasks", "edit");
  await commitTenantMutation(
    access.organizationId,
    userId,
    tenantDb
      .update(taskComments)
      .set({ body, updatedAt: new Date() })
      .where(eq(taskComments.id, commentId)),
  );
}
export async function deleteTaskComment(
  userId: string,
  taskId: string,
  commentId: string,
): Promise<void> {
  const access = await verifyTaskAccess(userId, taskId, "delete");
  if (!access) throw DomainError.notFound("Task not found.");
  const tenantDb = dbForTenant(access.organizationId);
  const [comment] = await tenantDb
    .select({ authorUserId: taskComments.authorUserId })
    .from(taskComments)
    .where(
      and(
        eq(taskComments.id, commentId),
        eq(taskComments.taskId, taskId),
        eq(taskComments.organizationId, access.organizationId),
        isNull(taskComments.deletedAt),
      ),
    )
    .limit(1);
  if (!comment) throw DomainError.notFound("Comment not found.");
  if (comment.authorUserId !== userId) throw new ModulePermissionDeniedError("tasks", "delete");
  await commitTenantMutation(
    access.organizationId,
    userId,
    tenantDb
      .update(taskComments)
      .set({ deletedAt: new Date() })
      .where(eq(taskComments.id, commentId)),
  );
}
/** Compatibility adapter: returns only the newest bounded window. */
export async function listTaskActivity(
  userId: string,
  taskId: string,
): Promise<TaskActivityEntry[] | null> {
  return (await listTaskActivityPage(userId, taskId))?.items ?? null;
}
export async function listTaskActivityPage(
  userId: string,
  taskId: string,
  options: HistoryOptions = {},
): Promise<HistoryPage<TaskActivityEntry> | null> {
  const access = await verifyTaskAccess(userId, taskId, "read");
  if (!access) return null;
  const window = historyWindow(
    ["listTaskActivity", access.organizationId, taskId],
    { at: taskAuditLogs.createdAt, id: taskAuditLogs.id, createdAt: taskAuditLogs.createdAt },
    options,
  );
  const tenantDb = dbForTenant(access.organizationId);
  const rows = await tenantDb
    .select({
      id: taskAuditLogs.id,
      action: taskAuditLogs.action,
      actorUserId: taskAuditLogs.actorUserId,
      actorName: user.name,
      newValues: taskAuditLogs.newValues,
      oldValues: taskAuditLogs.oldValues,
      createdAt: taskAuditLogs.createdAt,
      ...window.fields,
    })
    .from(taskAuditLogs)
    .leftJoin(user, eq(taskAuditLogs.actorUserId, user.id))
    .where(
      and(
        eq(taskAuditLogs.taskId, taskId),
        eq(taskAuditLogs.organizationId, access.organizationId),
        window.where,
      ),
    )
    .orderBy(...window.orderBy)
    .limit(window.limit);
  const page = window.page(rows);
  return {
    ...page,
    items: page.items.map((r) => ({
      ...r,
      actorName: r.actorName ?? null,
      newValues: r.newValues as Record<string, unknown> | null,
      oldValues: r.oldValues as Record<string, unknown> | null,
    })),
  };
}
