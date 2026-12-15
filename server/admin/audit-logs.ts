import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { boundedPaginationOptions } from "@/schemas/pagination";
import { db } from "@/server/db/client";
import { auditLogs, platformAdminActions, organizations } from "@/db/schema";
import { user } from "@/db/auth-schema";
import { DomainError } from "@/server/domain-errors";
import { auditSnapshot } from "./audit-projection";
import { buildPaginationMeta, paginationOffset, type PaginatedResult } from "@/utils/pagination";

export type AdminAuditLogRow = {
  id: string;
  source: "platform" | "workspace";
  action: string;
  entityType: string;
  entityId: string | null;
  ipAddress: string | null;
  metadata: ReturnType<typeof auditSnapshot>;
  beforeSnapshot: ReturnType<typeof auditSnapshot>;
  afterSnapshot: ReturnType<typeof auditSnapshot>;
  reason: string | null;
  outcome: "recorded" | "completed";
  createdAt: Date;
  actorName: string | null;
  actorEmail: string | null;
  orgName: string | null;
};
type Options = {
  query?: string;
  page?: number;
  pageSize?: number;
  entityType?: string;
  actor?: string;
  dateFrom?: string;
  dateTo?: string;
  source?: string;
};

const feed = sql`WITH feed AS (
  SELECT 'platform:' || id AS id, 'platform' AS source, action, entity_type, entity_id, ip_address,
    NULL::jsonb AS metadata, before_snapshot, after_snapshot, reason, created_at,
    platform_admin_user_id AS actor_id, organization_id FROM ${platformAdminActions}
  UNION ALL
  SELECT 'workspace:' || id, 'workspace', action, entity_type, entity_id, ip_address,
    metadata, NULL::jsonb, NULL::jsonb, NULL::text, created_at, actor_user_id, organization_id FROM ${auditLogs}
)`;
const joins = sql`FROM feed f LEFT JOIN ${user} ON f.actor_id = ${user.id}
  LEFT JOIN ${organizations} ON f.organization_id = ${organizations.id}`;
function filters(opts: Options): SQL {
  const conditions: SQL[] = [];
  if (opts.source && !["platform", "workspace"].includes(opts.source))
    throw DomainError.validation("Invalid audit source.");
  if (opts.source) conditions.push(sql`f.source = ${opts.source}`);
  if (opts.query?.trim()) {
    const q = `%${opts.query.trim()}%`;
    conditions.push(
      sql`(f.action ILIKE ${q} OR f.entity_type ILIKE ${q} OR f.entity_id ILIKE ${q})`,
    );
  }
  if (opts.entityType) conditions.push(sql`f.entity_type = ${opts.entityType}`);
  if (opts.actor?.trim()) {
    const q = `%${opts.actor.trim()}%`;
    conditions.push(sql`(${user.name} ILIKE ${q} OR ${user.email} ILIKE ${q})`);
  }
  for (const [value, end] of [
    [opts.dateFrom, false],
    [opts.dateTo, true],
  ] as const) {
    if (!value) continue;
    const date = new Date(`${value}T00:00:00.000Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value
    )
      throw DomainError.validation("Invalid audit date. Use YYYY-MM-DD.");
    if (end) {
      date.setUTCDate(date.getUTCDate() + 1);
      conditions.push(sql`f.created_at < ${date.toISOString()}::timestamp`);
    } else conditions.push(sql`f.created_at >= ${date.toISOString()}::timestamp`);
  }
  if (opts.dateFrom && opts.dateTo && opts.dateFrom > opts.dateTo)
    throw DomainError.validation("Audit end date must be on or after start date.");
  return conditions.length ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
}
async function rows(opts: Options, limit: number, offset = 0): Promise<AdminAuditLogRow[]> {
  const result =
    await db.execute(sql`${feed} SELECT f.id, f.source, f.action, f.entity_type AS "entityType", f.entity_id AS "entityId",
    f.ip_address AS "ipAddress", f.metadata, f.before_snapshot AS "beforeSnapshot", f.after_snapshot AS "afterSnapshot",
    coalesce(f.reason, CASE WHEN jsonb_typeof(f.after_snapshot->'reason')='string' THEN f.after_snapshot->>'reason' END) AS reason,
    (f.created_at AT TIME ZONE 'UTC') AS "createdAt", ${user.name} AS "actorName", ${user.email} AS "actorEmail", ${organizations.name} AS "orgName"
    ${joins} ${filters(opts)} ORDER BY f.created_at DESC, f.id DESC LIMIT ${limit} OFFSET ${offset}`);
  return result.rows.map(
    (row) =>
      ({
        ...row,
        createdAt: new Date(String(row.createdAt)),
        metadata: auditSnapshot(row.metadata),
        beforeSnapshot: auditSnapshot(row.beforeSnapshot),
        afterSnapshot: auditSnapshot(row.afterSnapshot),
        reason: typeof row.reason === "string" ? row.reason.slice(0, 500) : null,
        outcome:
          auditSnapshot(row.afterSnapshot)?.outcome === "completed" ? "completed" : "recorded",
      }) as AdminAuditLogRow,
  );
}
export async function listAdminAuditLogs(
  options: Options = {},
): Promise<PaginatedResult<AdminAuditLogRow>> {
  const opts = boundedPaginationOptions(options, 20);
  const { page = 1, pageSize = 20 } = opts;
  const result = await db.execute(sql`${feed} SELECT count(*) AS total ${joins} ${filters(opts)}`);
  const pagination = buildPaginationMeta(Number(result.rows[0]?.total ?? 0), page, pageSize);
  return {
    data: await rows(opts, pagination.pageSize, paginationOffset(page, pageSize)),
    pagination,
  };
}
export async function exportAdminAuditLogs(
  opts: Omit<Options, "page" | "pageSize"> = {},
): Promise<AdminAuditLogRow[]> {
  return rows(opts, 10000);
}
