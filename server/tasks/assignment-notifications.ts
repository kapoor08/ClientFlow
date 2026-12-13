import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { tasks, projects, organizationMemberships } from "@/db/schema";
import { user } from "@/db/auth-schema";
import { dispatchNotification } from "@/server/notifications/data";
import { onTaskAssigned, onTaskStatusChanged, onTaskCommentAdded } from "@/server/email/triggers";

type Input = {
  organizationId: string;
  taskId: string;
  actorUserId: string;
  kind: "assigned" | "status" | "comment";
  // Supplied only for assignment events: exact additions returned under the task lock.
  addedIds?: string[];
  fromStatus?: string;
  toStatus?: string;
  snippet?: string;
};
export async function notifyTaskAssignees(input: Input) {
  if (input.addedIds?.length === 0) return;
  const tenantDb = dbForTenant(input.organizationId);
  const [task] = await tenantDb
    .select({
      title: tasks.title,
      refNumber: tasks.refNumber,
      projectId: tasks.projectId,
      dueDate: tasks.dueDate,
    })
    .from(tasks)
    .where(
      and(
        eq(tasks.id, input.taskId),
        eq(tasks.organizationId, input.organizationId),
        isNull(tasks.deletedAt),
      ),
    )
    .limit(1);
  if (!task) return;
  const recipients = await tenantDb
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .innerJoin(
      organizationMemberships,
      and(
        eq(organizationMemberships.userId, user.id),
        eq(organizationMemberships.organizationId, input.organizationId),
        eq(organizationMemberships.status, "active"),
      ),
    )
    .where(
      and(
        eq(user.isSuspended, false),
        isNull(user.deletedAt),
        input.addedIds
          ? inArray(user.id, [...new Set(input.addedIds)])
          : sql`exists (
        select 1 from task_assignees a where a.task_id=${input.taskId} and a.user_id=${user.id})`,
      ),
    );
  const others = recipients.filter((r) => r.id !== input.actorUserId);
  if (!others.length) return;
  const title =
    input.kind === "assigned"
      ? "Task assigned to you"
      : input.kind === "comment"
        ? "New comment on your task"
        : `Task status changed: ${input.toStatus}`;
  await dispatchNotification({
    organizationId: input.organizationId,
    recipientUserIds: others.map((r) => r.id),
    eventKey:
      input.kind === "assigned"
        ? "task_assigned"
        : input.kind === "status"
          ? "task_status_changed"
          : "task_comment_added",
    title,
    body: task.title,
    url: `/tasks?task=${task.refNumber ?? input.taskId}`,
  });
  const [[actor], [project]] = await Promise.all([
    tenantDb
      .select({ name: user.name, email: user.email })
      .from(user)
      .where(eq(user.id, input.actorUserId))
      .limit(1),
    tenantDb
      .select({ name: projects.name })
      .from(projects)
      .where(
        and(eq(projects.id, task.projectId), eq(projects.organizationId, input.organizationId)),
      )
      .limit(1),
  ]);
  if (!actor?.email) return;
  const common = {
    task: { id: input.taskId, title: task.title, dueDate: task.dueDate },
    project: { id: task.projectId, name: project?.name ?? "Unknown project" },
    actor: { id: input.actorUserId, name: actor.name ?? "A teammate", email: actor.email },
  };
  const emails = others
    .filter((r) => r.email)
    .map((r) => ({ ...r, name: r.name ?? "Team member" }));
  if (input.kind === "assigned")
    await Promise.all(emails.map((assignee) => onTaskAssigned({ ...common, assignee })));
  else if (input.kind === "status")
    await onTaskStatusChanged({
      ...common,
      recipients: emails,
      fromStatus: input.fromStatus ?? "",
      toStatus: input.toStatus ?? "",
    });
  else
    await onTaskCommentAdded({
      ...common,
      recipients: emails,
      commentSnippet: input.snippet ?? "",
    });
}
