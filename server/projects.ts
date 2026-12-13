import { dbForTenant } from "@/server/db/tenant-db";
import { tenantWhere, tenantRecordWhere } from "@/server/db/tenant-scope";
import { projectBudgetCents } from "@/schemas/creation-commands";
import { createProjectCommand, validateProjectClient } from "@/server/commands/create";
import { issueCommandActor } from "@/server/commands/actor";
import { boundedPaginationOptions } from "@/schemas/pagination";
import { DomainError } from "@/server/domain-errors";
import { databaseProjectClientError } from "@/server/projects/errors";
import "server-only";
import { commitTenantMutation } from "@/server/outbox/commit";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { clients, projects } from "@/db/schema";

import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import {
  DEFAULT_PAGE_SIZE,
  buildPaginationMeta,
  paginationOffset,
  type PaginationMeta,
} from "@/utils/pagination";
import {
  type ProjectFormValues,
  type ProjectStatus,
  type ProjectPriority,
  type ProjectBudgetType,
} from "@/schemas/projects";
import { assertSameTenant } from "@/server/auth/tenant-guard";
import { resolveModulePermissionsForUser } from "@/server/auth/permissions";
import { assertModuleAction, moduleActionPermissions } from "@/server/auth/module-action";
import type { ModulePermissions } from "@/config/role-permissions";
export type ProjectModuleAccess = ModulePermissions & {
  canReadClients: boolean;
  canReadTasks: boolean;
  organizationId: string;
  organizationName: string;
  roleKey: string | null;
};
export type ProjectListItem = {
  id: string;
  name: string;
  clientId: string;
  clientName: string;
  status: ProjectStatus;
  priority: ProjectPriority | null;
  startDate: Date | null;
  dueDate: Date | null;
  taskCount: number | null;
  createdAt: Date;
  updatedAt: Date;
};
export type ProjectDetail = {
  id: string;
  name: string;
  clientId: string;
  clientName: string;
  description: string | null;
  status: ProjectStatus;
  priority: ProjectPriority | null;
  startDate: Date | null;
  dueDate: Date | null;
  completedAt: Date | null;
  budgetType: ProjectBudgetType | null;
  budgetCents: number | null;
  createdAt: Date;
  updatedAt: Date;
};
const SORTABLE_COLUMNS = {
  name: projects.name,
  status: projects.status,
  priority: projects.priority,
  dueDate: projects.dueDate,
  createdAt: projects.createdAt,
  updatedAt: projects.updatedAt,
} as const;
type SortKey = keyof typeof SORTABLE_COLUMNS;
type ListProjectsOptions = {
  query?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  order?: "asc" | "desc";
  clientId?: string;
  status?: string;
  priority?: string;
  dateFrom?: Date;
  dateTo?: Date;
  /** When true, returns only soft-deleted (archived) projects. Default: false. */
  archivedOnly?: boolean;
};
function resolveSort(sort: string | undefined, order: "asc" | "desc") {
  const col =
    SORTABLE_COLUMNS[(sort as SortKey) in SORTABLE_COLUMNS ? (sort as SortKey) : "updatedAt"];
  return order === "asc" ? asc(col) : desc(col);
}
function parseBudgetToCents(budget: string): number | null {
  if (!budget.trim()) return null;
  const dollars = parseFloat(budget);
  if (isNaN(dollars) || dollars < 0) return null;
  return Math.round(dollars * 100);
}
function formatBudgetFromCents(cents: number | null): string {
  if (cents === null) return "";
  return (cents / 100).toFixed(2);
}
export async function getProjectModuleAccessForUser(
  userId: string,
): Promise<ProjectModuleAccess | null> {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) return null;
  // Capabilities remain independent and include the current member's exceptions.
  const perms = await resolveModulePermissionsForUser({
    organizationId: context.organizationId,
    roleKey: context.roleKey,
    moduleKey: "projects",
    memberOverrides: context.memberPermissionOverrides,
    roleConfig: context.rolePermissionsConfig,
  });
  const clientPerms = await resolveModulePermissionsForUser({
    organizationId: context.organizationId,
    roleKey: context.roleKey,
    moduleKey: "clients",
    memberOverrides: context.memberPermissionOverrides,
    roleConfig: context.rolePermissionsConfig,
  });
  const taskPerms = await resolveModulePermissionsForUser({
    organizationId: context.organizationId,
    roleKey: context.roleKey,
    moduleKey: "tasks",
    memberOverrides: context.memberPermissionOverrides,
    roleConfig: context.rolePermissionsConfig,
  });
  return {
    organizationId: context.organizationId,
    organizationName: context.organizationName,
    roleKey: context.roleKey,
    canReadClients: clientPerms.visible === true,
    canReadTasks: taskPerms.visible === true,
    ...moduleActionPermissions(perms),
  };
}
export async function listProjectsForUser(
  userId: string,
  options: ListProjectsOptions = {},
): Promise<{
  access: ProjectModuleAccess | null;
  projects: ProjectListItem[];
  pagination: PaginationMeta;
}> {
  const access = await getProjectModuleAccessForUser(userId);
  const emptyPagination = buildPaginationMeta(0, 1, DEFAULT_PAGE_SIZE);
  if (!access) {
    return { access: null, projects: [], pagination: emptyPagination };
  }
  assertModuleAction(access, "projects", "read");
  options = boundedPaginationOptions(options, DEFAULT_PAGE_SIZE);
  const {
    query = "",
    page = 1,
    pageSize = DEFAULT_PAGE_SIZE,
    sort,
    order = "desc",
    clientId,
    status,
    priority,
    dateFrom,
    dateTo,
  } = options;
  const trimmedQuery = query.trim();
  const whereClause = tenantWhere(
    projects,
    access.organizationId,
    options.archivedOnly ? isNotNull(projects.deletedAt) : isNull(projects.deletedAt),
    clientId ? eq(projects.clientId, clientId) : undefined,
    trimmedQuery
      ? or(
          ilike(projects.name, `%${trimmedQuery}%`),
          access.canReadClients ? ilike(clients.name, `%${trimmedQuery}%`) : undefined,
        )
      : undefined,
    status ? eq(projects.status, status) : undefined,
    priority ? eq(projects.priority, priority) : undefined,
    dateFrom ? gte(projects.startDate, dateFrom) : undefined,
    dateTo ? lte(projects.startDate, dateTo) : undefined,
  );
  const tenantDb = dbForTenant(access.organizationId);
  const [totalResult, rows] = await Promise.all([
    tenantDb
      .select({ total: count(projects.id) })
      .from(projects)
      .leftJoin(
        clients,
        tenantWhere(
          clients,
          access.organizationId,
          and(
            eq(projects.clientId, clients.id),
            eq(projects.organizationId, clients.organizationId),
          ),
          isNull(clients.deletedAt),
        ),
      )
      .where(whereClause),
    tenantDb
      .select({
        id: projects.id,
        name: projects.name,
        clientId: projects.clientId,
        clientName: access.canReadClients ? clients.name : sql<string | null>`NULL`,
        status: projects.status,
        priority: projects.priority,
        startDate: projects.startDate,
        dueDate: projects.dueDate,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
        taskCount: access.canReadTasks
          ? sql<number>`(
          SELECT COUNT(*) FROM tasks
          WHERE tasks.project_id = ${projects.id}
            AND tasks.organization_id = ${projects.organizationId}
            AND tasks.deleted_at IS NULL
            AND tasks.parent_task_id IS NULL
        )`
          : sql<null>`NULL`,
      })
      .from(projects)
      .leftJoin(
        clients,
        tenantWhere(
          clients,
          access.organizationId,
          and(
            eq(projects.clientId, clients.id),
            eq(projects.organizationId, clients.organizationId),
          ),
          isNull(clients.deletedAt),
        ),
      )
      .where(whereClause)
      .orderBy(resolveSort(sort, order), asc(projects.name), asc(projects.id))
      .limit(pageSize)
      .offset(paginationOffset(page, pageSize)),
  ]);
  const total = totalResult[0]?.total ?? 0;
  const pagination = buildPaginationMeta(total, page, pageSize);
  return {
    access,
    projects: rows.map((p) => ({
      ...p,
      clientName: access.canReadClients ? (p.clientName ?? "Unknown Client") : "Restricted client",
      status: p.status as ProjectStatus,
      priority: p.priority as ProjectPriority | null,
      taskCount: access.canReadTasks ? Number(p.taskCount ?? 0) : null,
    })),
    pagination,
  };
}
export async function getProjectDetailForUser(userId: string, projectId: string) {
  const access = await getProjectModuleAccessForUser(userId);
  if (!access) {
    return { access: null, project: null };
  }
  assertModuleAction(access, "projects", "read");
  const tenantDb = dbForTenant(access.organizationId);
  const rows = await tenantDb
    .select({
      id: projects.id,
      organizationId: projects.organizationId,
      name: projects.name,
      clientId: projects.clientId,
      clientName: access.canReadClients ? clients.name : sql<string | null>`NULL`,
      description: projects.description,
      status: projects.status,
      priority: projects.priority,
      startDate: projects.startDate,
      dueDate: projects.dueDate,
      completedAt: projects.completedAt,
      budgetType: projects.budgetType,
      budgetCents: projects.budgetCents,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
    })
    .from(projects)
    .leftJoin(
      clients,
      tenantWhere(
        clients,
        access.organizationId,
        and(eq(projects.clientId, clients.id), eq(projects.organizationId, clients.organizationId)),
        isNull(clients.deletedAt),
      ),
    )
    .where(
      tenantRecordWhere(projects, access.organizationId, projectId, isNull(projects.deletedAt)),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return { access, project: null };
  assertSameTenant(row.organizationId, access.organizationId, {
    entity: "project",
    entityId: row.id,
  });
  return {
    access,
    project: {
      ...row,
      clientName: access.canReadClients
        ? (row.clientName ?? "Unknown Client")
        : "Restricted client",
      status: row.status as ProjectStatus,
      priority: row.priority as ProjectPriority | null,
      budgetType: row.budgetType as ProjectBudgetType | null,
    } satisfies ProjectDetail,
  };
}
export async function getProjectForEditForUser(userId: string, projectId: string) {
  const detail = await getProjectDetailForUser(userId, projectId);
  if (!detail.access || !detail.project) {
    return { access: detail.access, project: null };
  }
  const p = detail.project;
  return {
    access: detail.access,
    project: {
      id: p.id,
      values: {
        name: p.name,
        clientId: p.clientId,
        description: p.description ?? "",
        status: p.status,
        priority: p.priority ?? "medium",
        startDate: p.startDate,
        dueDate: p.dueDate,
        budgetType: p.budgetType ?? "",
        budget: formatBudgetFromCents(p.budgetCents),
      } satisfies ProjectFormValues,
    },
  };
}
export async function createProjectForUser(userId: string, input: ProjectFormValues) {
  const access = await getProjectModuleAccessForUser(userId);
  if (!access) throw DomainError.forbidden("No active organization was found for this account.");
  assertModuleAction(access, "projects", "create");
  const actor = issueCommandActor(
    { kind: "session", userId, organizationId: access.organizationId },
    ["projects:create"],
  );
  const result = await createProjectCommand(actor, {
    name: input.name,
    clientId: input.clientId,
    description: input.description,
    status: input.status,
    priority: input.priority || null,
    startDate: input.startDate,
    dueDate: input.dueDate,
    budgetType: input.budgetType || null,
    budgetCents: projectBudgetCents(input.budget ?? ""),
  });
  return { ...result, access };
}
export async function updateProjectForUser(
  userId: string,
  projectId: string,
  input: ProjectFormValues,
) {
  const access = await getProjectModuleAccessForUser(userId);
  if (!access) {
    throw DomainError.forbidden("No active organization was found for this account.");
  }
  assertModuleAction(access, "projects", "edit");
  const tenantDb = dbForTenant(access.organizationId);
  const existing = await tenantDb
    .select({
      id: projects.id,
      name: projects.name,
      status: projects.status,
      priority: projects.priority,
    })
    .from(projects)
    .where(
      tenantRecordWhere(projects, access.organizationId, projectId, isNull(projects.deletedAt)),
    )
    .limit(1);
  if (!existing[0]) {
    throw DomainError.notFound("Project not found.");
  }
  await validateProjectClient(access.organizationId, input.clientId);
  try {
    const changed = await commitTenantMutation(
      access.organizationId,
      userId,
      tenantDb
        .update(projects)
        .set({
          clientId: input.clientId,
          name: input.name.trim(),
          description: input.description.trim() || null,
          status: input.status,
          priority: input.priority || null,
          startDate: input.startDate,
          dueDate: input.dueDate,
          budgetType: input.budgetType || null,
          budgetCents: parseBudgetToCents(input.budget ?? ""),
          updatedAt: new Date(),
        })
        .where(
          tenantRecordWhere(projects, access.organizationId, projectId, isNull(projects.deletedAt)),
        )
        .returning({ id: projects.id }),
    );
    if (!changed.length) throw DomainError.conflict("Project changed. Refresh and try again.");
  } catch (error) {
    throw databaseProjectClientError(error) ?? error;
  }
  return { projectId, access };
}
export async function deleteProjectForUser(userId: string, projectId: string) {
  const access = await getProjectModuleAccessForUser(userId);
  if (!access) {
    throw DomainError.forbidden("No active organization was found for this account.");
  }
  assertModuleAction(access, "projects", "delete");
  const tenantDb = dbForTenant(access.organizationId);
  const existing = await tenantDb
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(
      tenantRecordWhere(projects, access.organizationId, projectId, isNull(projects.deletedAt)),
    )
    .limit(1);
  if (!existing[0]) {
    throw DomainError.notFound("Project not found.");
  }
  await commitTenantMutation(
    access.organizationId,
    userId,
    tenantDb
      .update(projects)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(tenantRecordWhere(projects, access.organizationId, projectId)),
  );
}
export async function restoreProjectForUser(userId: string, projectId: string) {
  const access = await getProjectModuleAccessForUser(userId);
  if (!access) {
    throw DomainError.forbidden("No active organization was found for this account.");
  }
  assertModuleAction(access, "projects", "restore");
  const tenantDb = dbForTenant(access.organizationId);
  const existing = await tenantDb
    .select({
      id: projects.id,
      name: projects.name,
      clientId: projects.clientId,
      deletedAt: projects.deletedAt,
    })
    .from(projects)
    .where(tenantRecordWhere(projects, access.organizationId, projectId))
    .limit(1);
  if (!existing[0]) {
    throw DomainError.notFound("Project not found.");
  }
  if (!existing[0].deletedAt) {
    throw DomainError.conflict("Project is not archived.");
  }
  await validateProjectClient(access.organizationId, existing[0].clientId);
  try {
    const changed = await commitTenantMutation(
      access.organizationId,
      userId,
      tenantDb
        .update(projects)
        .set({ deletedAt: null, updatedAt: new Date() })
        .where(
          tenantRecordWhere(
            projects,
            access.organizationId,
            projectId,
            isNotNull(projects.deletedAt),
          ),
        )
        .returning({ id: projects.id }),
    );
    if (!changed.length) throw DomainError.conflict("Project changed. Refresh and try again.");
  } catch (error) {
    throw databaseProjectClientError(error) ?? error;
  }
}
