import { dbForTenant } from "@/server/db/tenant-db";
import { tenantWhere } from "@/server/db/tenant-scope";
import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { organizationMemberships, projects, taskBoardColumns, tasks } from "@/db/schema";
import { user } from "@/db/auth-schema";

import { TaskReferenceError } from "./errors";
import { taskAssigneesSchema } from "@/schemas/task-assignees";
export { TaskReferenceError } from "./errors";

/** Validate the entire replacement before clearing existing assignments. */
export async function validateTaskAssignees(organizationId: string, userIds: string[]) {
  taskAssigneesSchema.parse({ userIds });
  const ids = [...new Set(userIds)];
  if (!ids.length) return [];
  const tenantDb = dbForTenant(organizationId);
  const members = await tenantDb
    .select({ userId: organizationMemberships.userId, name: user.name })
    .from(organizationMemberships)
    .innerJoin(user, eq(user.id, organizationMemberships.userId))
    .where(
      tenantWhere(
        organizationMemberships,
        organizationId,
        eq(organizationMemberships.status, "active"),
        inArray(organizationMemberships.userId, ids),
        eq(user.isSuspended, false),
        isNull(user.deletedAt),
      ),
    );
  const valid = new Map(members.map((member) => [member.userId, member]));
  if (ids.some((id) => !valid.has(id)))
    throw new TaskReferenceError(
      "assigneeUserId",
      "Assignees must be active members of this workspace.",
    );
  return ids.map((id) => valid.get(id)!);
}

export async function validateTaskReferences(input: {
  organizationId: string;
  projectId: string;
  columnId?: string | null;
  parentTaskId?: string | null;
  assigneeUserId?: string | null;
  taskId?: string;
}) {
  const tenantDb = dbForTenant(input.organizationId);
  const [project] = await tenantDb
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.id, input.projectId),
        eq(projects.organizationId, input.organizationId),
        isNull(projects.deletedAt),
      ),
    )
    .limit(1);
  if (!project)
    throw new TaskReferenceError("projectId", "Project is unavailable in this workspace.");
  // Columns are workspace-wide, rather than project-owned.
  if (input.columnId != null) {
    const [column] = await tenantDb
      .select({ id: taskBoardColumns.id })
      .from(taskBoardColumns)
      .where(
        and(
          eq(taskBoardColumns.id, input.columnId),
          eq(taskBoardColumns.organizationId, input.organizationId),
        ),
      )
      .limit(1);
    if (!column)
      throw new TaskReferenceError("columnId", "Column is unavailable in this workspace.");
  }
  if (input.parentTaskId != null) {
    if (input.parentTaskId === input.taskId)
      throw new TaskReferenceError("parentTaskId", "A task cannot be its own parent.");
    const [parent] = await tenantDb
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.id, input.parentTaskId),
          eq(tasks.organizationId, input.organizationId),
          eq(tasks.projectId, input.projectId),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (!parent)
      throw new TaskReferenceError(
        "parentTaskId",
        "Parent task must be active and belong to the selected project.",
      );
  }
  if (input.assigneeUserId != null)
    await validateTaskAssignees(input.organizationId, [input.assigneeUserId]);
}
