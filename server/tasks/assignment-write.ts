import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";
import { sql } from "drizzle-orm";

import { taskAssigneesSchema } from "@/schemas/task-assignees";
import { TaskReferenceError } from "./errors";

export function normalizeTaskAssignments<
  T extends { assigneeUserIds?: string[]; assigneeUserId?: string | null },
>(input: T): T {
  if (input.assigneeUserIds === undefined) return input;
  if (!taskAssigneesSchema.safeParse({ userIds: input.assigneeUserIds }).success)
    throw new TaskReferenceError(
      "assigneeUserId",
      "Supply an explicit list of up to 500 assignees.",
    );
  const ids = [...new Set(input.assigneeUserIds)];
  if (input.assigneeUserId !== undefined && input.assigneeUserId !== (ids[0] ?? null))
    throw new TaskReferenceError(
      "assigneeUserId",
      "The primary assignee must match the first assignee.",
    );
  return { ...input, assigneeUserId: ids[0] ?? null, assigneeUserIds: ids };
}

export function taskPrimaryReplacement(
  organizationId: string,
  taskId: string,
  actorId: string,
  primaryId: string | null,
) {
  const tenantDb = dbForTenant(organizationId);
  return tenantDb.execute(
    sql`select clientflow_set_task_primary(${organizationId},${taskId},${actorId},${primaryId}) as change`,
  );
}

export function taskAssignmentReplacement(
  organizationId: string,
  taskId: string,
  actorId: string,
  ids: string[],
) {
  const tenantDb = dbForTenant(organizationId);
  return tenantDb.execute(sql`select clientflow_replace_task_assignees(${organizationId},${taskId},${actorId},
    ARRAY(select jsonb_array_elements_text(${JSON.stringify([...new Set(ids)])}::jsonb))) as change`);
}
export function assignmentAdditions(result: unknown): string[] {
  const change = (result as { rows?: { change?: { addedIds?: unknown } }[] } | undefined)?.rows?.[0]
    ?.change;
  return Array.isArray(change?.addedIds) && change.addedIds.every((id) => typeof id === "string")
    ? change.addedIds
    : [];
}
