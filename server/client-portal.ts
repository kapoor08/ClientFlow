import { dbForTenant } from "@/server/db/tenant-db";
import "server-only";

import { and, count, desc, eq, isNull, isNotNull, lt, not, inArray, sql } from "drizzle-orm";
import { clients, invoices, projectFiles as projectFilesTable, projects, tasks } from "@/db/schema";
import { user } from "@/db/auth-schema";
import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import { resolveMemberEffectivePermissions } from "@/config/role-permissions";
import { assertModuleAction, type PermissionModule } from "@/server/auth/module-action";
import { getInvoiceReadAccess } from "@/server/invoices/read-access";

type PortalModule = Extract<PermissionModule, `portal-${string}`>;
export type PortalVisibility = {
  projects: boolean;
  tasks: boolean;
  files: boolean;
  invoices: boolean;
};

async function getPortalContextForUser(userId: string, moduleKey?: PortalModule) {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context || context.roleKey !== "client") return null;
  const permissions = resolveMemberEffectivePermissions(
    "client",
    context.rolePermissionsConfig,
    context.memberPermissionOverrides,
  );
  const portalVisibility = {
    projects: permissions["portal-projects"]?.visible === true,
    tasks: permissions["portal-tasks"]?.visible === true,
    files: permissions["portal-files"]?.visible === true,
    invoices: permissions["portal-invoices"]?.visible === true,
  };
  if (moduleKey)
    assertModuleAction(
      permissions[moduleKey] ?? {
        visible: false,
        canCreate: false,
        canEdit: false,
        canDelete: false,
      },
      moduleKey,
      "read",
    );
  return { ...context, portalVisibility };
}

const DONE_STATUSES = ["done", "completed"] as const;
const TERMINAL_PROJECT_STATUSES = ["completed", "cancelled"] as const;

// ── Types ──────────────────────────────────────────────────────────────────────

export type PortalClient = {
  id: string;
  name: string;
};

export type PortalProject = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  priority: string | null;
  startDate: Date | null;
  dueDate: Date | null;
  clientName: string | null;
};

export type PortalTask = {
  id: string;
  title: string;
  status: string;
  priority: string | null;
  dueDate: Date | null;
  projectName: string | null;
};

export type PortalFile = {
  id: string;
  fileName: string;
  mimeType: string | null;
  sizeBytes: number | null;
  storageUrl: string;
  projectName: string | null;
  createdAt: Date;
};

export type PortalHomeSummary = {
  visibility: PortalVisibility;
  orgName: string;
  clientName: string | null;
  totalProjects: number;
  activeProjects: number;
  openTasks: number;
  overdueTasks: number;
  totalFiles: number;
  recentProjects: PortalProject[];
};

// ── Helpers ────────────────────────────────────────────────────────────────────

/** Find the client record whose contactEmail matches the logged-in user's email. */
async function findLinkedClientId(orgId: string, userEmail: string): Promise<string | null> {
  const tenantDb = dbForTenant(orgId);
  const [row] = await tenantDb
    .select({ id: clients.id })
    .from(clients)
    .where(
      and(
        eq(clients.organizationId, orgId),
        eq(clients.contactEmail, userEmail),
        isNull(clients.deletedAt),
      ),
    )
    .limit(1);

  return row?.id ?? null;
}

/** Scope projects to the linked client record. Returns no rows when no client record is linked. */
function projectFilter(orgId: string, clientId: string | null) {
  if (!clientId) {
    // No client record linked to this user's email - show nothing rather than leaking all org data
    return sql`false`;
  }
  return and(
    eq(projects.organizationId, orgId),
    eq(projects.clientId, clientId),
    isNull(projects.deletedAt),
  );
}

// ── Public API ─────────────────────────────────────────────────────────────────

export async function getPortalHomeForUser(userId: string): Promise<PortalHomeSummary | null> {
  const context = await getPortalContextForUser(userId);
  if (!context) return null;

  const orgId = context.organizationId;

  const tenantDb = dbForTenant(context.organizationId);
  const [userRow] = await tenantDb
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);

  if (!userRow) return null;

  const clientId = await findLinkedClientId(orgId, userRow.email);

  // Fetch client name if we found a match
  let clientName: string | null = null;
  if (clientId) {
    const [clientRow] = await tenantDb
      .select({ name: clients.name })
      .from(clients)
      .where(
        and(eq(clients.id, clientId), eq(clients.organizationId, orgId), isNull(clients.deletedAt)),
      )
      .limit(1);
    clientName = clientRow?.name ?? null;
  }

  const filter = projectFilter(orgId, clientId);
  const now = new Date();

  const [
    totalProjectRows,
    activeProjectRows,
    openTaskRows,
    overdueTaskRows,
    totalFileRows,
    recentProjectRows,
  ] = await Promise.all([
    context.portalVisibility.projects && clientId
      ? tenantDb
          .select({ value: count(projects.id) })
          .from(projects)
          .where(filter)
      : [],

    context.portalVisibility.projects && clientId
      ? tenantDb
          .select({ value: count(projects.id) })
          .from(projects)
          .where(and(filter, not(inArray(projects.status, TERMINAL_PROJECT_STATUSES))))
      : [],

    context.portalVisibility.tasks && clientId
      ? tenantDb
          .select({ value: count(tasks.id) })
          .from(tasks)
          .innerJoin(projects, eq(tasks.projectId, projects.id))
          .where(
            and(
              filter,
              eq(tasks.organizationId, orgId),
              isNull(tasks.deletedAt),
              not(inArray(tasks.status, DONE_STATUSES)),
            ),
          )
      : [],

    context.portalVisibility.tasks && clientId
      ? tenantDb
          .select({ value: count(tasks.id) })
          .from(tasks)
          .innerJoin(projects, eq(tasks.projectId, projects.id))
          .where(
            and(
              filter,
              eq(tasks.organizationId, orgId),
              isNull(tasks.deletedAt),
              not(inArray(tasks.status, DONE_STATUSES)),
              isNotNull(tasks.dueDate),
              lt(tasks.dueDate, now),
            ),
          )
      : [],

    context.portalVisibility.files && clientId
      ? tenantDb
          .select({ value: count(projectFilesTable.id) })
          .from(projectFilesTable)
          .innerJoin(projects, eq(projectFilesTable.projectId, projects.id))
          .where(and(filter, eq(projectFilesTable.organizationId, orgId)))
      : [],

    context.portalVisibility.projects && clientId
      ? tenantDb
          .select({
            id: projects.id,
            name: projects.name,
            description: projects.description,
            status: projects.status,
            priority: projects.priority,
            startDate: projects.startDate,
            dueDate: projects.dueDate,
            clientName: clients.name,
          })
          .from(projects)
          .leftJoin(clients, eq(projects.clientId, clients.id))
          .where(filter)
          .orderBy(desc(projects.updatedAt), desc(projects.id))
          .limit(5)
      : [],
  ]);

  return {
    visibility: context.portalVisibility,
    orgName: context.organizationName,
    clientName,
    totalProjects: totalProjectRows[0]?.value ?? 0,
    activeProjects: activeProjectRows[0]?.value ?? 0,
    openTasks: openTaskRows[0]?.value ?? 0,
    overdueTasks: overdueTaskRows[0]?.value ?? 0,
    totalFiles: totalFileRows[0]?.value ?? 0,
    recentProjects: recentProjectRows,
  };
}

export async function getPortalProjectsForUser(userId: string): Promise<PortalProject[] | null> {
  const context = await getPortalContextForUser(userId, "portal-projects");
  if (!context) return null;

  const orgId = context.organizationId;
  const tenantDb = dbForTenant(context.organizationId);
  const [userRow] = await tenantDb
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  if (!userRow) return null;

  const clientId = await findLinkedClientId(orgId, userRow.email);
  if (!clientId) return [];
  const filter = projectFilter(orgId, clientId);

  return tenantDb
    .select({
      id: projects.id,
      name: projects.name,
      description: projects.description,
      status: projects.status,
      priority: projects.priority,
      startDate: projects.startDate,
      dueDate: projects.dueDate,
      clientName: clients.name,
    })
    .from(projects)
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .where(filter)
    .orderBy(desc(projects.updatedAt), desc(projects.id));
}

export async function getPortalProjectDetailForUser(
  userId: string,
  projectId: string,
): Promise<{
  visibility: PortalVisibility;
  project: PortalProject;
  tasks: PortalTask[];
  files: PortalFile[];
} | null> {
  const context = await getPortalContextForUser(userId, "portal-projects");
  if (!context) return null;

  const orgId = context.organizationId;
  const tenantDb = dbForTenant(context.organizationId);
  const [userRow] = await tenantDb
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  if (!userRow) return null;

  const clientId = await findLinkedClientId(orgId, userRow.email);
  if (!clientId) return null;
  const filter = projectFilter(orgId, clientId);

  const [projectRow] = await tenantDb
    .select({
      id: projects.id,
      name: projects.name,
      description: projects.description,
      status: projects.status,
      priority: projects.priority,
      startDate: projects.startDate,
      dueDate: projects.dueDate,
      clientName: clients.name,
    })
    .from(projects)
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .where(and(filter, eq(projects.id, projectId)))
    .limit(1);

  if (!projectRow) return null;

  const [projectTasks, projectFiles] = await Promise.all([
    context.portalVisibility.tasks && clientId
      ? tenantDb
          .select({
            id: tasks.id,
            title: tasks.title,
            status: tasks.status,
            priority: tasks.priority,
            dueDate: tasks.dueDate,
            projectName: projects.name,
          })
          .from(tasks)
          .leftJoin(projects, eq(tasks.projectId, projects.id))
          .where(
            and(
              eq(tasks.organizationId, orgId),
              eq(tasks.projectId, projectId),
              isNull(tasks.deletedAt),
            ),
          )
          .orderBy(tasks.status, tasks.dueDate, desc(tasks.id))
      : [],

    context.portalVisibility.files && clientId
      ? tenantDb
          .select({
            id: projectFilesTable.id,
            fileName: projectFilesTable.fileName,
            mimeType: projectFilesTable.mimeType,
            sizeBytes: projectFilesTable.sizeBytes,
            storageUrl: projectFilesTable.storageUrl,
            projectName: projects.name,
            createdAt: projectFilesTable.createdAt,
          })
          .from(projectFilesTable)
          .leftJoin(projects, eq(projectFilesTable.projectId, projects.id))
          .where(
            and(
              eq(projectFilesTable.organizationId, orgId),
              eq(projectFilesTable.projectId, projectId),
            ),
          )
          .orderBy(desc(projectFilesTable.createdAt), desc(projectFilesTable.id))
      : [],
  ]);

  return {
    visibility: context.portalVisibility,
    project: projectRow,
    tasks: projectTasks,
    files: projectFiles,
  };
}

export async function getPortalTasksForUser(userId: string): Promise<PortalTask[] | null> {
  const context = await getPortalContextForUser(userId, "portal-tasks");
  if (!context) return null;

  const orgId = context.organizationId;
  const tenantDb = dbForTenant(context.organizationId);
  const [userRow] = await tenantDb
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  if (!userRow) return null;

  const clientId = await findLinkedClientId(orgId, userRow.email);
  if (!clientId) return [];
  const filter = projectFilter(orgId, clientId);

  return tenantDb
    .select({
      id: tasks.id,
      title: tasks.title,
      status: tasks.status,
      priority: tasks.priority,
      dueDate: tasks.dueDate,
      projectName: context.portalVisibility.projects ? projects.name : sql<string | null>`NULL`,
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(and(filter, eq(tasks.organizationId, orgId), isNull(tasks.deletedAt)))
    .orderBy(tasks.status, desc(tasks.updatedAt), desc(tasks.id));
}

export type PortalInvoice = {
  id: string;
  status: string;
  amountDueCents: number | null;
  amountPaidCents: number | null;
  currencyCode: string | null;
  invoiceUrl: string | null;
  dueAt: Date | null;
  paidAt: Date | null;
  createdAt: Date;
};

export async function getPortalInvoicesForUser(userId: string): Promise<PortalInvoice[] | null> {
  const context = await getPortalContextForUser(userId, "portal-invoices");
  if (!context) return null;
  const access = await getInvoiceReadAccess(userId);
  if (!access) return null;

  const tenantDb = dbForTenant(access.context.organizationId);
  return tenantDb
    .select({
      id: invoices.id,
      status: invoices.status,
      amountDueCents: invoices.amountDueCents,
      amountPaidCents: invoices.amountPaidCents,
      currencyCode: invoices.currencyCode,
      invoiceUrl: invoices.invoiceUrl,
      dueAt: invoices.dueAt,
      paidAt: invoices.paidAt,
      createdAt: invoices.createdAt,
    })
    .from(invoices)
    .where(access.predicate)
    .orderBy(desc(invoices.createdAt), desc(invoices.id));
}

export async function getPortalFilesForUser(userId: string): Promise<PortalFile[] | null> {
  const context = await getPortalContextForUser(userId, "portal-files");
  if (!context) return null;

  const orgId = context.organizationId;
  const tenantDb = dbForTenant(context.organizationId);
  const [userRow] = await tenantDb
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  if (!userRow) return null;

  const clientId = await findLinkedClientId(orgId, userRow.email);
  if (!clientId) return [];
  const filter = projectFilter(orgId, clientId);

  return tenantDb
    .select({
      id: projectFilesTable.id,
      fileName: projectFilesTable.fileName,
      mimeType: projectFilesTable.mimeType,
      sizeBytes: projectFilesTable.sizeBytes,
      storageUrl: projectFilesTable.storageUrl,
      projectName: context.portalVisibility.projects ? projects.name : sql<string | null>`NULL`,
      createdAt: projectFilesTable.createdAt,
    })
    .from(projectFilesTable)
    .innerJoin(projects, eq(projectFilesTable.projectId, projects.id))
    .where(and(filter, eq(projectFilesTable.organizationId, orgId)))
    .orderBy(desc(projectFilesTable.createdAt), desc(projectFilesTable.id));
}
