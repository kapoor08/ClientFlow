import { dbForTenant } from "@/server/db/tenant-db";
import { tenantWhere, tenantRecordWhere } from "@/server/db/tenant-scope";
import { createClientCommand } from "@/server/commands/create";
import { issueCommandActor } from "@/server/commands/actor";
import { boundedPaginationOptions } from "@/schemas/pagination";
import { DomainError } from "@/server/domain-errors";
import "server-only";
import { commitTenantMutation } from "@/server/outbox/commit";
import { assertSameTenant } from "@/server/auth/tenant-guard";
import { resolveModulePermissionsForUser } from "@/server/auth/permissions";
import { assertModuleAction, moduleActionPermissions } from "@/server/auth/module-action";
import type { ModulePermissions } from "@/config/role-permissions";
import { asc, count, desc, eq, gte, ilike, inArray, isNull, lte, or } from "drizzle-orm";
import { clients, projects } from "@/db/schema";

import { getOrganizationSettingsContextForUser } from "@/server/organization-settings";
import {
  DEFAULT_PAGE_SIZE,
  buildPaginationMeta,
  paginationOffset,
  type PaginationMeta,
} from "@/utils/pagination";
import { CLIENT_STATUS_OPTIONS, type ClientFormValues, type ClientStatus } from "@/schemas/clients";
export type ClientModuleAccess = ModulePermissions & {
  canReadProjects: boolean;
  organizationId: string;
  organizationName: string;
  roleKey: string | null;
};
// Server query projections retain Date values. Presentation/wire types live in
// shared/contracts/clients.ts and are produced by clients/transport.ts.
export type ClientListItem = {
  id: string;
  name: string;
  company: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  status: ClientStatus;
  projectCount: number | null;
  createdAt: Date;
  updatedAt: Date;
};
export type ClientDetail = {
  id: string;
  name: string;
  company: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  status: ClientStatus;
  notes: string | null;
  projectCount: number | null;
  createdAt: Date;
  updatedAt: Date;
};
export type ClientLinkedProject = {
  id: string;
  name: string;
  status: string;
  dueDate: Date | null;
  updatedAt: Date;
};
const SORTABLE_COLUMNS = {
  name: clients.name,
  company: clients.company,
  status: clients.status,
  createdAt: clients.createdAt,
  updatedAt: clients.updatedAt,
} as const;
type SortKey = keyof typeof SORTABLE_COLUMNS;
type ListClientsOptions = {
  query?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  order?: "asc" | "desc";
  status?: string;
  dateFrom?: Date;
  dateTo?: Date;
};
function resolveSort(sort: string | undefined, order: "asc" | "desc") {
  const col =
    SORTABLE_COLUMNS[(sort as SortKey) in SORTABLE_COLUMNS ? (sort as SortKey) : "updatedAt"];
  return order === "asc" ? asc(col) : desc(col);
}
function normalizeClientInput(input: ClientFormValues): ClientFormValues {
  return {
    name: input.name.trim(),
    company: input.company.trim(),
    contactName: input.contactName.trim(),
    contactEmail: input.contactEmail.trim().toLowerCase(),
    contactPhone: input.contactPhone.trim(),
    status: input.status,
    notes: input.notes?.trim(),
  };
}
export async function getClientModuleAccessForUser(
  userId: string,
): Promise<ClientModuleAccess | null> {
  const context = await getOrganizationSettingsContextForUser(userId);
  if (!context) {
    return null;
  }
  // Capabilities remain independent and include the current member's exceptions.
  const perms = await resolveModulePermissionsForUser({
    organizationId: context.organizationId,
    roleKey: context.roleKey,
    moduleKey: "clients",
    memberOverrides: context.memberPermissionOverrides,
    roleConfig: context.rolePermissionsConfig,
  });
  const projectPerms = await resolveModulePermissionsForUser({
    organizationId: context.organizationId,
    roleKey: context.roleKey,
    moduleKey: "projects",
    memberOverrides: context.memberPermissionOverrides,
    roleConfig: context.rolePermissionsConfig,
  });
  return {
    organizationId: context.organizationId,
    organizationName: context.organizationName,
    roleKey: context.roleKey,
    canReadProjects: projectPerms.visible === true,
    ...moduleActionPermissions(perms),
  };
}
export async function listClientsForUser(
  userId: string,
  options: ListClientsOptions = {},
): Promise<{
  access: ClientModuleAccess | null;
  clients: ClientListItem[];
  pagination: PaginationMeta;
}> {
  const access = await getClientModuleAccessForUser(userId);
  const emptyPagination = buildPaginationMeta(0, 1, DEFAULT_PAGE_SIZE);
  if (!access) {
    return { access: null, clients: [], pagination: emptyPagination };
  }
  assertModuleAction(access, "clients", "read");
  options = boundedPaginationOptions(options, DEFAULT_PAGE_SIZE);
  const {
    query = "",
    page = 1,
    pageSize = DEFAULT_PAGE_SIZE,
    sort,
    order = "desc",
    status,
    dateFrom,
    dateTo,
  } = options;
  const trimmedQuery = query.trim();
  const whereClause = tenantWhere(
    clients,
    access.organizationId,
    isNull(clients.deletedAt),
    trimmedQuery
      ? or(
          ilike(clients.name, `%${trimmedQuery}%`),
          ilike(clients.company, `%${trimmedQuery}%`),
          ilike(clients.contactName, `%${trimmedQuery}%`),
          ilike(clients.contactEmail, `%${trimmedQuery}%`),
        )
      : undefined,
    status ? eq(clients.status, status) : undefined,
    dateFrom ? gte(clients.createdAt, dateFrom) : undefined,
    dateTo ? lte(clients.createdAt, dateTo) : undefined,
  );
  const tenantDb = dbForTenant(access.organizationId);
  const [totalResult, rows] = await Promise.all([
    tenantDb
      .select({ total: count(clients.id) })
      .from(clients)
      .where(whereClause),
    tenantDb
      .select({
        id: clients.id,
        name: clients.name,
        company: clients.company,
        contactName: clients.contactName,
        contactEmail: clients.contactEmail,
        contactPhone: clients.contactPhone,
        status: clients.status,
        createdAt: clients.createdAt,
        updatedAt: clients.updatedAt,
      })
      .from(clients)
      .where(whereClause)
      .orderBy(resolveSort(sort, order), asc(clients.name), asc(clients.id))
      .limit(pageSize)
      .offset(paginationOffset(page, pageSize)),
  ]);
  const total = totalResult[0]?.total ?? 0;
  const pagination = buildPaginationMeta(total, page, pageSize);
  const clientIds = rows.map((c) => c.id);
  const countsByClientId = new Map<string, number>();
  if (access.canReadProjects && clientIds.length > 0) {
    const projectCounts = await tenantDb
      .select({
        clientId: projects.clientId,
        projectCount: count(projects.id),
      })
      .from(projects)
      .where(
        tenantWhere(
          projects,
          access.organizationId,
          inArray(projects.clientId, clientIds),
          isNull(projects.deletedAt),
        ),
      )
      .groupBy(projects.clientId);
    for (const row of projectCounts) {
      countsByClientId.set(row.clientId, row.projectCount);
    }
  }
  return {
    access,
    clients: rows.map((c) => ({
      ...c,
      status: c.status as ClientStatus,
      projectCount: access.canReadProjects ? (countsByClientId.get(c.id) ?? 0) : null,
    })),
    pagination,
  };
}
export async function getClientDetailForUser(userId: string, clientId: string) {
  const access = await getClientModuleAccessForUser(userId);
  if (!access) {
    return {
      access: null,
      client: null,
      linkedProjects: [] as ClientLinkedProject[],
    };
  }
  assertModuleAction(access, "clients", "read");
  const tenantDb = dbForTenant(access.organizationId);
  const clientRows = await tenantDb
    .select({
      id: clients.id,
      organizationId: clients.organizationId,
      name: clients.name,
      company: clients.company,
      contactName: clients.contactName,
      contactEmail: clients.contactEmail,
      contactPhone: clients.contactPhone,
      status: clients.status,
      notes: clients.notes,
      createdAt: clients.createdAt,
      updatedAt: clients.updatedAt,
    })
    .from(clients)
    .where(tenantRecordWhere(clients, access.organizationId, clientId, isNull(clients.deletedAt)))
    .limit(1);
  const clientRow = clientRows[0];
  if (clientRow) {
    assertSameTenant(clientRow.organizationId, access.organizationId, {
      entity: "client",
      entityId: clientRow.id,
    });
  }
  if (!clientRow) {
    return {
      access,
      client: null,
      linkedProjects: [] as ClientLinkedProject[],
    };
  }
  const linkedProjects = access.canReadProjects
    ? await tenantDb
        .select({
          id: projects.id,
          name: projects.name,
          status: projects.status,
          dueDate: projects.dueDate,
          updatedAt: projects.updatedAt,
        })
        .from(projects)
        .where(
          tenantWhere(
            projects,
            access.organizationId,
            eq(projects.clientId, clientId),
            isNull(projects.deletedAt),
          ),
        )
        .orderBy(desc(projects.updatedAt), asc(projects.name), asc(projects.id))
    : [];
  return {
    access,
    client: {
      ...clientRow,
      status: clientRow.status as ClientStatus,
      projectCount: access.canReadProjects ? linkedProjects.length : null,
    } satisfies ClientDetail,
    linkedProjects,
  };
}
export async function getClientForEditForUser(userId: string, clientId: string) {
  const detail = await getClientDetailForUser(userId, clientId);
  if (!detail.access || !detail.client) {
    return { access: detail.access, client: null };
  }
  return {
    access: detail.access,
    client: {
      id: detail.client.id,
      values: {
        name: detail.client.name,
        company: detail.client.company ?? "",
        contactName: detail.client.contactName ?? "",
        contactEmail: detail.client.contactEmail ?? "",
        contactPhone: detail.client.contactPhone ?? "",
        status: detail.client.status,
        notes: detail.client.notes ?? "",
      } satisfies ClientFormValues,
    },
  };
}
export async function createClientForUser(userId: string, input: ClientFormValues) {
  const access = await getClientModuleAccessForUser(userId);
  if (!access) throw DomainError.forbidden("No active organization was found for this account.");
  assertModuleAction(access, "clients", "create");
  const actor = issueCommandActor(
    { kind: "session", userId, organizationId: access.organizationId },
    ["clients:create"],
  );
  const result = await createClientCommand(actor, input);
  return { ...result, access };
}
export async function updateClientForUser(
  userId: string,
  clientId: string,
  input: ClientFormValues,
) {
  const access = await getClientModuleAccessForUser(userId);
  if (!access) {
    throw DomainError.forbidden("No active organization was found for this account.");
  }
  assertModuleAction(access, "clients", "edit");
  const tenantDb = dbForTenant(access.organizationId);
  const existing = await tenantDb
    .select({
      id: clients.id,
      name: clients.name,
      status: clients.status,
      company: clients.company,
    })
    .from(clients)
    .where(tenantRecordWhere(clients, access.organizationId, clientId, isNull(clients.deletedAt)))
    .limit(1);
  if (!existing[0]) {
    throw DomainError.notFound("Client not found.");
  }
  const values = normalizeClientInput(input);
  if (!values.name) {
    throw DomainError.validation("Client name is required.");
  }
  if (!CLIENT_STATUS_OPTIONS.some((o) => o.value === values.status)) {
    throw DomainError.validation("Select a valid client status.");
  }
  await commitTenantMutation(
    access.organizationId,
    userId,
    tenantDb
      .update(clients)
      .set({
        name: values.name,
        company: values.company || null,
        contactName: values.contactName || null,
        contactEmail: values.contactEmail || null,
        contactPhone: values.contactPhone || null,
        status: values.status,
        notes: values.notes || null,
        updatedAt: new Date(),
      })
      .where(tenantRecordWhere(clients, access.organizationId, clientId)),
  );
  return { clientId, access };
}
export async function deleteClientForUser(userId: string, clientId: string) {
  const access = await getClientModuleAccessForUser(userId);
  if (!access) {
    throw DomainError.forbidden("No active organization was found for this account.");
  }
  assertModuleAction(access, "clients", "delete");
  const tenantDb = dbForTenant(access.organizationId);
  const existing = await tenantDb
    .select({ id: clients.id, name: clients.name })
    .from(clients)
    .where(tenantRecordWhere(clients, access.organizationId, clientId, isNull(clients.deletedAt)))
    .limit(1);
  if (!existing[0]) {
    throw DomainError.notFound("Client not found.");
  }
  await commitTenantMutation(
    access.organizationId,
    userId,
    tenantDb
      .update(clients)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(tenantRecordWhere(clients, access.organizationId, clientId)),
  );
}
