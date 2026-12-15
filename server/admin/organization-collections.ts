import "server-only";
import { and, asc, count, desc, eq, ilike, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user } from "@/db/auth-schema";
import { clients, projects, organizationMemberships, roles } from "@/db/schema";
import type { AdminOrganizationDetail } from "@/types/admin/organization-detail";
import type { CollectionQuery, OrgCollection } from "@/schemas/admin/collection-views";
import { buildPaginationMeta, paginationOffset } from "@/utils/pagination";
import { boundedPaginationOptions } from "@/schemas/pagination";

type Result = Pick<AdminOrganizationDetail, "members" | "projects" | "clients" | "collection">;
export async function getAdminOrgCollection(
  orgId: string,
  key: OrgCollection,
  query: CollectionQuery,
): Promise<Result> {
  query = boundedPaginationOptions(query, 20, 100);
  const result: Result = { members: [], projects: [], clients: [], collection: null };
  // Match literal substrings, including '%' and '_', rather than SQL wildcards.
  const pattern = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`;
  const direction = query.order === "asc" ? asc : desc;
  let total: number;
  if (key === "members") {
    const where = and(
      eq(organizationMemberships.organizationId, orgId),
      query.q
        ? ilike(sql`concat_ws(' ', ${user.name}, ${user.email}, ${roles.name})`, pattern)
        : undefined,
      query.status ? eq(organizationMemberships.status, query.status) : undefined,
      query.role ? eq(roles.key, query.role) : undefined,
    );
    const [summary] = await db
      .select({ total: count() })
      .from(organizationMemberships)
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .innerJoin(user, eq(organizationMemberships.userId, user.id))
      .where(where);
    total = summary.total;
    const sort = {
      userName: user.name,
      roleName: roles.name,
      status: organizationMemberships.status,
      joinedAt: organizationMemberships.joinedAt,
    };
    result.members = await db
      .select({
        id: organizationMemberships.id,
        status: organizationMemberships.status,
        joinedAt: organizationMemberships.joinedAt,
        roleName: roles.name,
        roleKey: roles.key,
        userName: user.name,
        userEmail: user.email,
      })
      .from(organizationMemberships)
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .innerJoin(user, eq(organizationMemberships.userId, user.id))
      .where(where)
      .orderBy(
        sql`${direction(sort[query.sort as keyof typeof sort] ?? sort.joinedAt)} nulls last`,
        asc(organizationMemberships.id),
      )
      .limit(query.pageSize)
      .offset(paginationOffset(query.page, query.pageSize));
  } else {
    const table = key === "projects" ? projects : clients;
    const where = and(
      eq(table.organizationId, orgId),
      isNull(table.deletedAt),
      query.q ? ilike(table.name, pattern) : undefined,
      query.status ? eq(table.status, query.status) : undefined,
    );
    const [summary] = await db.select({ total: count() }).from(table).where(where);
    total = summary.total;
    const sort = { name: table.name, status: table.status, createdAt: table.createdAt };
    result[key] = await db
      .select({ id: table.id, name: table.name, status: table.status, createdAt: table.createdAt })
      .from(table)
      .where(where)
      .orderBy(direction(sort[query.sort as keyof typeof sort] ?? sort.createdAt), asc(table.id))
      .limit(query.pageSize)
      .offset(paginationOffset(query.page, query.pageSize));
  }
  result.collection = {
    key,
    query,
    pagination: buildPaginationMeta(total, query.page, query.pageSize),
  };
  return result;
}
