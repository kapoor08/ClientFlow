import { dbForTenant } from "@/server/db/tenant-db";
import { reportDiagnostic } from "@/server/observability/diagnostics";
import { historyWindow } from "@/server/db/history-pagination";
import type { HistoryOptions, HistoryPage } from "@/schemas/history-pagination";
import "server-only";
import { boundedPaginationOptions } from "@/schemas/pagination";
import { buildPaginationMeta, paginationOffset } from "@/utils/pagination";

import { and, desc, eq, sql, isNull } from "drizzle-orm";

import { timeEntries, projects, tasks, taskAuditLogs } from "@/db/schema";
import { user } from "@/db/auth-schema";
import { getTimeEntryContext, validTimeEntryScope } from "@/server/time-entries-access";
import { logTimeSchema, type LogTimeInput } from "@/schemas/time-entries";
import { TimeEntryError } from "@/server/time-entries-errors";
export type { LogTimeInput } from "@/schemas/time-entries";
import { writeAuditLog } from "@/server/security/audit";

export type TimeEntryItem = {
  projectName?: string | null;
  id: string;
  projectId: string;
  taskId: string | null;
  taskTitle: string | null;
  userId: string;
  userName: string;
  minutes: number;
  description: string | null;
  loggedAt: Date;
  createdAt: Date;
};

export type ProjectTimeSummary = {
  totalMinutes: number;
  entryCount: number;
};
/** Full-history aggregate; pagination must not change the displayed total. */
export async function getTimeEntryHistoryTotal(
  userId: string,
  scope: { taskId?: string; projectId?: string },
): Promise<number | null> {
  const ctx = await getTimeEntryContext(userId, "read", scope.taskId != null);
  if (!ctx) return null;
  if (!scope.taskId && !scope.projectId)
    throw new TimeEntryError("Select a task or project.", 422, "INVALID_TIME_ENTRY_REFERENCE");
  const tenantDb = dbForTenant(ctx.organizationId);
  const [row] = await tenantDb
    .select({ total: sql<number>`coalesce(sum(${timeEntries.minutes}),0)` })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.organizationId, ctx.organizationId),
        validTimeEntryScope(ctx.organizationId),
        scope.taskId
          ? eq(timeEntries.taskId, scope.taskId)
          : eq(timeEntries.projectId, scope.projectId!),
      ),
    );
  return Number(row?.total ?? 0);
}

export async function logTimeForUser(
  userId: string,
  input: LogTimeInput,
): Promise<{ entryId: string }> {
  const ctx = await getTimeEntryContext(userId, "create", input?.taskId != null);
  if (!ctx)
    throw new TimeEntryError("No active organization found.", 403, "NO_ACTIVE_ORGANIZATION");

  const parsed = logTimeSchema.safeParse(input);
  if (!parsed.success)
    throw new TimeEntryError(
      "Invalid time entry input.",
      422,
      "INVALID_TIME_ENTRY",
      parsed.error.issues[0]?.path[0]?.toString(),
    );
  input = parsed.data;

  // Verify project belongs to the org and get name
  const tenantDb = dbForTenant(ctx.organizationId);
  const [project] = await tenantDb
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(
      and(
        eq(projects.id, input.projectId),
        eq(projects.organizationId, ctx.organizationId),
        isNull(projects.deletedAt),
      ),
    )
    .limit(1);

  if (!project)
    throw new TimeEntryError(
      "Project is unavailable in this workspace.",
      422,
      "INVALID_TIME_ENTRY_REFERENCE",
      "projectId",
    );

  // Fetch task title if provided
  let taskTitle: string | null = null;
  if (input.taskId != null) {
    const [task] = await tenantDb
      .select({ title: tasks.title })
      .from(tasks)
      .where(
        and(
          eq(tasks.id, input.taskId),
          eq(tasks.organizationId, ctx.organizationId),
          eq(tasks.projectId, input.projectId),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (!task)
      throw new TimeEntryError(
        "Task must be active and belong to the selected project.",
        422,
        "INVALID_TIME_ENTRY_REFERENCE",
        "taskId",
      );
    taskTitle = task.title;
  }

  const id = crypto.randomUUID();

  const insert = tenantDb.insert(timeEntries).values({
    id,
    organizationId: ctx.organizationId,
    projectId: input.projectId,
    taskId: input.taskId ?? null,
    userId,
    minutes: input.minutes,
    description: input.description?.trim() || null,
    loggedAt: input.loggedAt ? new Date(input.loggedAt) : new Date(),
  });

  if (input.taskId != null) {
    const taskAudit = tenantDb.insert(taskAuditLogs).values({
      id: crypto.randomUUID(),
      organizationId: ctx.organizationId,
      taskId: input.taskId,
      actorUserId: userId,
      action: "time.logged",
      newValues: {
        minutes: input.minutes,
        description: input.description?.trim() || null,
      },
    });
    await tenantDb.batch([insert, taskAudit]);
  } else await insert;

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "time_entry.created",
    entityType: "time_entry",
    entityId: id,
    metadata: {
      project: project.name,
      minutes: input.minutes,
      ...(taskTitle ? { task: taskTitle } : {}),
      ...(input.description ? { description: input.description.trim() } : {}),
    },
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.time.entries", error));

  return { entryId: id };
}

/** Compatibility adapter: returns only the newest bounded window. */
export async function listTimeEntriesForProject(
  userId: string,
  projectId: string,
): Promise<TimeEntryItem[] | null> {
  return (await listTimeEntriesForProjectPage(userId, projectId))?.items ?? null;
}
export async function listTimeEntriesForProjectPage(
  userId: string,
  projectId: string,
  options: HistoryOptions = {},
): Promise<HistoryPage<TimeEntryItem> | null> {
  const ctx = await getTimeEntryContext(userId, "read");
  if (!ctx) return null;
  const window = historyWindow(
    ["listTimeEntriesForProject", ctx.organizationId, projectId],
    { at: timeEntries.loggedAt, id: timeEntries.id, createdAt: timeEntries.createdAt },
    options,
  );

  const tenantDb = dbForTenant(ctx.organizationId);
  const rows = await tenantDb
    .select({
      id: timeEntries.id,
      projectId: timeEntries.projectId,
      taskId: ctx.timeAccess.canReadTasks ? timeEntries.taskId : sql<string | null>`NULL`,
      taskTitle: ctx.timeAccess.canReadTasks ? tasks.title : sql<string | null>`NULL`,
      userId: timeEntries.userId,
      userName: user.name,
      minutes: timeEntries.minutes,
      description: timeEntries.description,
      loggedAt: timeEntries.loggedAt,
      createdAt: timeEntries.createdAt,
      ...window.fields,
    })
    .from(timeEntries)
    .leftJoin(
      tasks,
      and(
        eq(timeEntries.taskId, tasks.id),
        eq(tasks.organizationId, ctx.organizationId),
        eq(tasks.projectId, timeEntries.projectId),
        isNull(tasks.deletedAt),
      ),
    )
    .leftJoin(user, eq(timeEntries.userId, user.id))
    .where(
      and(
        eq(timeEntries.projectId, projectId),
        eq(timeEntries.organizationId, ctx.organizationId),
        validTimeEntryScope(ctx.organizationId),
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
      userName: r.userName ?? "Unknown",
    })),
  };
}

/** Compatibility adapter: returns only the newest bounded window. */
export async function listTimeEntriesForTask(
  userId: string,
  taskId: string,
): Promise<TimeEntryItem[] | null> {
  return (await listTimeEntriesForTaskPage(userId, taskId))?.items ?? null;
}
export async function listTimeEntriesForTaskPage(
  userId: string,
  taskId: string,
  options: HistoryOptions = {},
): Promise<HistoryPage<TimeEntryItem> | null> {
  const ctx = await getTimeEntryContext(userId, "read", true);
  if (!ctx) return null;
  const window = historyWindow(
    ["listTimeEntriesForTask", ctx.organizationId, taskId],
    { at: timeEntries.loggedAt, id: timeEntries.id, createdAt: timeEntries.createdAt },
    options,
  );

  const tenantDb = dbForTenant(ctx.organizationId);
  const rows = await tenantDb
    .select({
      id: timeEntries.id,
      projectId: timeEntries.projectId,
      taskId: ctx.timeAccess.canReadTasks ? timeEntries.taskId : sql<string | null>`NULL`,
      taskTitle: ctx.timeAccess.canReadTasks ? tasks.title : sql<string | null>`NULL`,
      userId: timeEntries.userId,
      userName: user.name,
      minutes: timeEntries.minutes,
      description: timeEntries.description,
      loggedAt: timeEntries.loggedAt,
      createdAt: timeEntries.createdAt,
      ...window.fields,
    })
    .from(timeEntries)
    .leftJoin(
      tasks,
      and(
        eq(timeEntries.taskId, tasks.id),
        eq(tasks.organizationId, ctx.organizationId),
        eq(tasks.projectId, timeEntries.projectId),
        isNull(tasks.deletedAt),
      ),
    )
    .leftJoin(user, eq(timeEntries.userId, user.id))
    .where(
      and(
        eq(timeEntries.taskId, taskId),
        eq(timeEntries.organizationId, ctx.organizationId),
        validTimeEntryScope(ctx.organizationId),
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
      userName: r.userName ?? "Unknown",
    })),
  };
}

export async function deleteTimeEntryForUser(userId: string, entryId: string): Promise<void> {
  const ctx = await getTimeEntryContext(userId, "delete");
  if (!ctx)
    throw new TimeEntryError("No active organization found.", 403, "NO_ACTIVE_ORGANIZATION");

  const tenantDb = dbForTenant(ctx.organizationId);
  const [entry] = await tenantDb
    .select({ id: timeEntries.id, userId: timeEntries.userId })
    .from(timeEntries)
    .where(and(eq(timeEntries.id, entryId), eq(timeEntries.organizationId, ctx.organizationId)))
    .limit(1);

  if (!entry)
    throw new TimeEntryError(
      "Time entry is unavailable in this workspace.",
      404,
      "TIME_ENTRY_NOT_FOUND",
    );

  // Only the entry owner or admin can delete
  if (entry.userId !== userId && !ctx.canManageSettings) {
    throw new TimeEntryError(
      "You can only delete your own time entries.",
      403,
      "PERMISSION_DENIED",
    );
  }

  const [deleted] = await tenantDb
    .delete(timeEntries)
    .where(
      and(
        eq(timeEntries.id, entryId),
        eq(timeEntries.organizationId, ctx.organizationId),
        ctx.canManageSettings ? undefined : eq(timeEntries.userId, userId),
      ),
    )
    .returning({ id: timeEntries.id });
  if (!deleted)
    throw new TimeEntryError(
      "Time entry is unavailable in this workspace.",
      404,
      "TIME_ENTRY_NOT_FOUND",
    );

  writeAuditLog({
    organizationId: ctx.organizationId,
    actorUserId: userId,
    action: "time_entry.deleted",
    entityType: "time_entry",
    entityId: entryId,
  }).catch((error: unknown) => reportDiagnostic("error", "application.server.time.entries", error));
}

// ─── Org-wide listing + summary (used by /time-tracking) ────────────────────

export type OrgTimeEntryFilters = {
  projectId?: string;
  userId?: string;
  dateFrom?: Date;
  dateTo?: Date;
  page?: number;
  pageSize?: number;
};

export type OrgTimeEntriesPage = {
  entries: TimeEntryItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  totalMinutes: number;
};

export async function listTimeEntriesForOrg(
  userId: string,
  filters: OrgTimeEntryFilters = {},
): Promise<OrgTimeEntriesPage | null> {
  const ctx = await getTimeEntryContext(userId, "read");
  if (!ctx) return null;

  const { page, pageSize } = boundedPaginationOptions(filters, 25, 100);

  const conditions = [
    eq(timeEntries.organizationId, ctx.organizationId),
    validTimeEntryScope(ctx.organizationId),
  ];
  if (filters.projectId) conditions.push(eq(timeEntries.projectId, filters.projectId));
  if (filters.userId) conditions.push(eq(timeEntries.userId, filters.userId));
  if (filters.dateFrom) {
    conditions.push(sql`${timeEntries.loggedAt} >= ${filters.dateFrom.toISOString()}`);
  }
  if (filters.dateTo) {
    conditions.push(sql`${timeEntries.loggedAt} <= ${filters.dateTo.toISOString()}`);
  }
  const where = and(...conditions);

  const tenantDb = dbForTenant(ctx.organizationId);
  const [{ total = 0, total_minutes = 0 } = {}] = await tenantDb
    .select({
      total: sql<number>`count(*)`,
      total_minutes: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)`,
    })
    .from(timeEntries)
    .where(where);

  const rows = await tenantDb
    .select({
      id: timeEntries.id,
      projectId: timeEntries.projectId,
      projectName: projects.name,
      taskId: ctx.timeAccess.canReadTasks ? timeEntries.taskId : sql<string | null>`NULL`,
      taskTitle: ctx.timeAccess.canReadTasks ? tasks.title : sql<string | null>`NULL`,
      userId: timeEntries.userId,
      userName: user.name,
      minutes: timeEntries.minutes,
      description: timeEntries.description,
      loggedAt: timeEntries.loggedAt,
      createdAt: timeEntries.createdAt,
    })
    .from(timeEntries)
    .leftJoin(
      projects,
      and(
        eq(timeEntries.projectId, projects.id),
        eq(projects.organizationId, ctx.organizationId),
        isNull(projects.deletedAt),
      ),
    )
    .leftJoin(
      tasks,
      and(
        eq(timeEntries.taskId, tasks.id),
        eq(tasks.organizationId, ctx.organizationId),
        eq(tasks.projectId, timeEntries.projectId),
        isNull(tasks.deletedAt),
      ),
    )
    .leftJoin(user, eq(timeEntries.userId, user.id))
    .where(where)
    .orderBy(desc(timeEntries.loggedAt), desc(timeEntries.id))
    .limit(pageSize)
    .offset(paginationOffset(page, pageSize));

  return {
    entries: rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      taskId: r.taskId,
      taskTitle: r.taskTitle,
      userId: r.userId,
      userName: r.userName ?? "Unknown",
      minutes: r.minutes,
      description: r.description,
      loggedAt: r.loggedAt,
      createdAt: r.createdAt,
      projectName: r.projectName ?? null,
    })),
    pagination: {
      page,
      pageSize,
      total: Number(total ?? 0),
      totalPages: buildPaginationMeta(Number(total ?? 0), page, pageSize).pageCount,
    },
    totalMinutes: Number(total_minutes ?? 0),
  };
}

export type OrgTimeSummary = {
  weekMinutes: number;
  monthMinutes: number;
  allTimeMinutes: number;
};

export async function getOrgTimeSummary(userId: string): Promise<OrgTimeSummary> {
  const ctx = await getTimeEntryContext(userId, "read");
  if (!ctx) return { weekMinutes: 0, monthMinutes: 0, allTimeMinutes: 0 };

  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const tenantDb = dbForTenant(ctx.organizationId);
  const [row] = await tenantDb
    .select({
      week: sql<number>`coalesce(sum(case when ${timeEntries.loggedAt} >= ${weekAgo.toISOString()} then ${timeEntries.minutes} else 0 end), 0)`,
      month: sql<number>`coalesce(sum(case when ${timeEntries.loggedAt} >= ${monthAgo.toISOString()} then ${timeEntries.minutes} else 0 end), 0)`,
      all: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)`,
    })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.organizationId, ctx.organizationId),
        validTimeEntryScope(ctx.organizationId),
      ),
    );

  return {
    weekMinutes: Number(row?.week ?? 0),
    monthMinutes: Number(row?.month ?? 0),
    allTimeMinutes: Number(row?.all ?? 0),
  };
}

export async function getProjectTimeSummary(
  userId: string,
  projectId: string,
): Promise<ProjectTimeSummary> {
  const ctx = await getTimeEntryContext(userId, "read");
  if (!ctx) return { totalMinutes: 0, entryCount: 0 };

  const tenantDb = dbForTenant(ctx.organizationId);
  const [row] = await tenantDb
    .select({
      total: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.projectId, projectId),
        eq(timeEntries.organizationId, ctx.organizationId),
        validTimeEntryScope(ctx.organizationId),
      ),
    );

  return {
    totalMinutes: Number(row?.total ?? 0),
    entryCount: Number(row?.count ?? 0),
  };
}
