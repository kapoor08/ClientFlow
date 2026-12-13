import { dbForTenant } from "@/server/db/tenant-db";
import { DomainError } from "@/server/domain-errors";
import "server-only";
import { commitTenantMutation } from "@/server/outbox/commit";
import type { ModuleAction } from "@/server/auth/module-action";
import { and, asc, eq, isNull, isNotNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { tasks } from "@/db/schema";
import { user } from "@/db/auth-schema";

import { getAuthorizedTaskContext, taskProjectScope } from "@/server/auth/task-access";
import { TaskNotFoundError, TaskReferenceError } from "@/server/tasks/errors";
import { enforceTaskCreationLimit } from "@/server/subscription/plan-enforcement";
import { createSubtaskSchema } from "@/schemas/subtasks";
export type SubtaskItem = {
  id: string;
  title: string;
  status: string;
  assigneeUserId: string | null;
  assigneeName: string | null;
  createdAt: Date;
  tags: string[];
};
async function verifyTaskAccess(
  userId: string,
  taskId: string,
  action: ModuleAction,
): Promise<{
  organizationId: string;
  projectId: string;
} | null> {
  const context = await getAuthorizedTaskContext(userId, action);
  if (!context) return null;
  const tenantDb = dbForTenant(context.organizationId);
  const [task] = await tenantDb
    .select({ id: tasks.id, projectId: tasks.projectId })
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
  return { organizationId: context.organizationId, projectId: task.projectId };
}
export async function listSubtasksForTask(
  userId: string,
  parentTaskId: string,
): Promise<SubtaskItem[] | null> {
  const access = await verifyTaskAccess(userId, parentTaskId, "read");
  if (!access) return null;
  const assigneeUser = alias(user, "subtask_assignee");
  const tenantDb = dbForTenant(access.organizationId);
  const rows = await tenantDb
    .select({
      id: tasks.id,
      title: tasks.title,
      status: tasks.status,
      assigneeUserId: tasks.assigneeUserId,
      assigneeName: assigneeUser.name,
      createdAt: tasks.createdAt,
      tags: tasks.tags,
    })
    .from(tasks)
    .leftJoin(assigneeUser, eq(tasks.assigneeUserId, assigneeUser.id))
    .where(
      and(
        eq(tasks.parentTaskId, parentTaskId),
        eq(tasks.organizationId, access.organizationId),
        eq(tasks.projectId, access.projectId),
        isNull(tasks.deletedAt),
      ),
    )
    .orderBy(asc(tasks.createdAt));
  return rows.map((r) => ({ ...r, assigneeName: r.assigneeName ?? null }));
}
export async function createSubtaskForUser(
  userId: string,
  parentTaskId: string,
  title: string,
): Promise<{
  taskId: string;
}> {
  const access = await verifyTaskAccess(userId, parentTaskId, "create");
  if (!access) throw new TaskNotFoundError();
  const parsed = createSubtaskSchema.safeParse({ title });
  if (!parsed.success)
    throw new TaskReferenceError(
      "title",
      parsed.error.issues[0]?.message ?? "Invalid subtask title.",
    );
  // Same read-only preflight as parent tasks. The shared tasks INSERT trigger
  // makes the final admission and records exactly one monthly unit at commit.
  await enforceTaskCreationLimit(access.organizationId);
  const taskId = crypto.randomUUID();
  const trimmedTitle = parsed.data.title;
  const tenantDb = dbForTenant(access.organizationId);
  const insert = tenantDb.insert(tasks).values({
    id: taskId,
    organizationId: access.organizationId,
    projectId: access.projectId,
    parentTaskId,
    title: trimmedTitle,
    status: "todo",
    reporterUserId: userId,
  });
  await commitTenantMutation(access.organizationId, userId, insert);
  return { taskId };
}
export async function toggleSubtaskStatusForUser(
  userId: string,
  subtaskId: string,
  parentTaskId?: string,
): Promise<void> {
  const context = await getAuthorizedTaskContext(userId, "edit");
  if (!context) throw DomainError.forbidden("No active organization found.");
  const tenantDb = dbForTenant(context.organizationId);
  const [subtask] = await tenantDb
    .select({
      id: tasks.id,
      status: tasks.status,
      title: tasks.title,
      parentTaskId: tasks.parentTaskId,
      projectId: tasks.projectId,
    })
    .from(tasks)
    .where(
      and(
        eq(tasks.id, subtaskId),
        isNotNull(tasks.parentTaskId),
        parentTaskId ? eq(tasks.parentTaskId, parentTaskId) : undefined,
        eq(tasks.organizationId, context.organizationId),
        taskProjectScope(context.organizationId),
        isNull(tasks.deletedAt),
      ),
    )
    .limit(1);
  if (!subtask) throw DomainError.notFound("Subtask not found.");
  const parent = subtask.parentTaskId
    ? await verifyTaskAccess(userId, subtask.parentTaskId, "read")
    : null;
  if (!parent) throw DomainError.notFound("Parent task not found.");
  if (parent.projectId !== subtask.projectId)
    throw new TaskReferenceError(
      "parentTaskId",
      "Subtask and parent must belong to the same project.",
    );
  const newStatus = subtask.status === "done" ? "todo" : "done";
  await commitTenantMutation(
    context.organizationId,
    userId,
    tenantDb
      .update(tasks)
      .set({
        status: newStatus,
        completedAt: newStatus === "done" ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, subtaskId)),
  );
}
export async function deleteSubtaskForUser(
  userId: string,
  subtaskId: string,
  parentTaskId?: string,
): Promise<void> {
  const context = await getAuthorizedTaskContext(userId, "delete");
  if (!context) throw DomainError.forbidden("No active organization found.");
  const tenantDb = dbForTenant(context.organizationId);
  const [subtask] = await tenantDb
    .select({ title: tasks.title, parentTaskId: tasks.parentTaskId, projectId: tasks.projectId })
    .from(tasks)
    .where(
      and(
        eq(tasks.id, subtaskId),
        isNotNull(tasks.parentTaskId),
        parentTaskId ? eq(tasks.parentTaskId, parentTaskId) : undefined,
        eq(tasks.organizationId, context.organizationId),
        taskProjectScope(context.organizationId),
        isNull(tasks.deletedAt),
      ),
    )
    .limit(1);
  if (!subtask) throw DomainError.notFound("Subtask not found.");
  const parent = subtask.parentTaskId
    ? await verifyTaskAccess(userId, subtask.parentTaskId, "read")
    : null;
  if (!parent) throw DomainError.notFound("Parent task not found.");
  if (parent.projectId !== subtask.projectId)
    throw new TaskReferenceError(
      "parentTaskId",
      "Subtask and parent must belong to the same project.",
    );
  await commitTenantMutation(
    context.organizationId,
    userId,
    tenantDb
      .update(tasks)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(tasks.id, subtaskId),
          eq(tasks.organizationId, context.organizationId),
          taskProjectScope(context.organizationId),
          isNull(tasks.deletedAt),
        ),
      ),
  );
}
