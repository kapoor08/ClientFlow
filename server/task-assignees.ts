import { dbForTenant } from "@/server/db/tenant-db";
import { DomainError } from "@/server/domain-errors";
import "server-only";
import { commitTenantMutation } from "@/server/outbox/commit";
import { and, eq, isNull } from "drizzle-orm";
import { tasks } from "@/db/schema";

import { getAuthorizedTaskContext, taskProjectScope } from "@/server/auth/task-access";
import { validateTaskAssignees } from "@/server/tasks/relationships";
import { taskAssigneesSchema } from "@/schemas/task-assignees";
import {
  TaskNotFoundError,
  TaskReferenceError,
  databaseTaskAssignmentError,
} from "@/server/tasks/errors";
import { taskAssignmentReplacement } from "@/server/tasks/assignment-write";
export async function updateTaskAssigneesForUser(
  userId: string,
  taskId: string,
  userIds: string[],
): Promise<void> {
  const context = await getAuthorizedTaskContext(userId, "edit");
  if (!context) throw DomainError.forbidden("No active organization found.");
  if (!taskAssigneesSchema.safeParse({ userIds }).success)
    throw new TaskReferenceError(
      "assigneeUserId",
      "Supply an explicit list of up to 500 assignees.",
    );
  const tenantDb = dbForTenant(context.organizationId);
  const [task] = await tenantDb
    .select({ id: tasks.id })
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
  if (!task) throw new TaskNotFoundError();
  const newUsers = await validateTaskAssignees(context.organizationId, userIds);
  try {
    await commitTenantMutation(
      context.organizationId,
      userId,
      taskAssignmentReplacement(
        context.organizationId,
        taskId,
        userId,
        newUsers.map((member) => member.userId),
      ),
    );
  } catch (error) {
    throw databaseTaskAssignmentError(error) ?? error;
  }
}
