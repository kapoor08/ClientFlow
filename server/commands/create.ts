import { tenantRecordWhere } from "@/server/db/tenant-scope";
import "server-only";
import { asc, eq, isNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { dbForTenant } from "@/server/db/tenant-db";
import { clients, projects, tasks, taskBoardColumns } from "@/db/schema";
import { DomainError } from "@/server/domain-errors";
import { databaseProjectClientError } from "@/server/projects/errors";
import { commitTenantMutation, commitTenantBatch } from "@/server/outbox/commit";
import {
  enforceClientCap,
  enforceProjectCap,
  enforceTaskCreationLimit,
} from "@/server/subscription/plan-enforcement";
import { validateTaskReferences, validateTaskAssignees } from "@/server/tasks/relationships";
import {
  normalizeTaskAssignments,
  taskAssignmentReplacement,
} from "@/server/tasks/assignment-write";
import { databaseTaskAssignmentError, TaskReferenceError } from "@/server/tasks/errors";
import { assertTaskInputBounds } from "@/server/tasks/input-bounds";
import { assertCommandCapability, type CommandActor } from "./actor";
import {
  createClientCommandSchema,
  createProjectCommandSchema,
  createTaskCommandSchema,
} from "@/schemas/creation-commands";

export type CommandWrite = readonly [BatchItem<"pg">, ...BatchItem<"pg">[]];
export type CommandCommit = (queries: CommandWrite, result: unknown) => Promise<void>;
async function commit(
  actor: CommandActor,
  queries: CommandWrite,
  result: unknown,
  writer?: CommandCommit,
) {
  if (writer) return writer(queries, result);
  if (queries.length === 1)
    await commitTenantMutation(actor.organizationId, actor.userId, queries[0]);
  else
    await commitTenantBatch(actor.organizationId, actor.userId, [...queries] as [
      BatchItem<"pg">,
      ...BatchItem<"pg">[],
    ]);
}
export async function createClientCommand(
  actor: CommandActor,
  input: unknown,
  writer?: CommandCommit,
) {
  assertCommandCapability(actor, "clients:create");
  const db = dbForTenant(actor.organizationId);
  const data = createClientCommandSchema.parse(input);
  await enforceClientCap(actor.organizationId);
  const clientId = crypto.randomUUID();
  const write = db.insert(clients).values({
    ...data,
    id: clientId,
    organizationId: actor.organizationId,
    createdByUserId: actor.userId,
  });
  const result = { clientId };
  await commit(actor, [write], result, writer);
  return result;
}
export async function validateProjectClient(
  organizationId: string,
  clientId: string,
): Promise<void> {
  const db = dbForTenant(organizationId);
  const [client] = await db
    .select({ id: clients.id })
    .from(clients)
    .where(tenantRecordWhere(clients, organizationId, clientId, isNull(clients.deletedAt)))
    .limit(1);
  if (!client) throw DomainError.notFound("Client not found.");
}
export async function createProjectCommand(
  actor: CommandActor,
  input: unknown,
  writer?: CommandCommit,
) {
  assertCommandCapability(actor, "projects:create");
  const db = dbForTenant(actor.organizationId);
  const data = createProjectCommandSchema.parse(input);
  await validateProjectClient(actor.organizationId, data.clientId);
  await enforceProjectCap(actor.organizationId);
  const projectId = crypto.randomUUID();
  const write = db.insert(projects).values({
    ...data,
    id: projectId,
    organizationId: actor.organizationId,
    createdByUserId: actor.userId,
    completedAt: data.status === "completed" ? new Date() : null,
  });
  const result = { projectId };
  try {
    await commit(actor, [write], result, writer);
  } catch (error) {
    throw databaseProjectClientError(error) ?? error;
  }
  return result;
}
export async function createTaskCommand(
  actor: CommandActor,
  input: unknown,
  writer?: CommandCommit,
) {
  assertCommandCapability(actor, "tasks:create");
  const db = dbForTenant(actor.organizationId);
  assertTaskInputBounds(input);
  const parsed = createTaskCommandSchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === "columnId" || field === "parentTaskId")
      throw new TaskReferenceError(field, "Select a valid task reference.");
    throw parsed.error;
  }
  const data = normalizeTaskAssignments(parsed.data);
  if (data.assigneeUserIds !== undefined) {
    assertCommandCapability(actor, "tasks:assign-many");
    await validateTaskAssignees(actor.organizationId, data.assigneeUserIds);
  }
  await validateTaskReferences({ ...data, organizationId: actor.organizationId });
  let columnId = data.columnId ?? null;
  if (columnId === null) {
    const [first] = await db
      .select({ id: taskBoardColumns.id })
      .from(taskBoardColumns)
      .where(eq(taskBoardColumns.organizationId, actor.organizationId))
      .orderBy(asc(taskBoardColumns.position), asc(taskBoardColumns.id))
      .limit(1);
    columnId = first?.id ?? null;
  }
  await enforceTaskCreationLimit(actor.organizationId);
  const taskId = crypto.randomUUID();
  const now = new Date();
  const { assigneeUserIds, ...taskValues } = data;
  const write = db.insert(tasks).values({
    ...taskValues,
    id: taskId,
    organizationId: actor.organizationId,
    columnId,
    assigneeUserId: assigneeUserIds !== undefined ? null : data.assigneeUserId,
    reporterUserId: actor.userId,
    refNumber: `CF-${crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`,
    estimateSetAt: data.estimateMinutes !== null ? now : null,
    completedAt: data.status === "done" ? now : null,
  });
  const result = { taskId };
  try {
    if (assigneeUserIds !== undefined) {
      if (actor.userId === null)
        throw DomainError.forbidden("A user actor is required for assignment replacement.");
      await commit(
        actor,
        [
          write,
          taskAssignmentReplacement(actor.organizationId, taskId, actor.userId, assigneeUserIds),
        ],
        result,
        writer,
      );
    } else await commit(actor, [write], result, writer);
  } catch (error) {
    throw databaseTaskAssignmentError(error) ?? error;
  }
  return result;
}
