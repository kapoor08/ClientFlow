import "server-only";

import { asc, count, desc, eq, isNull, isNotNull, sql } from "drizzle-orm";
import { boundedPaginationOptions } from "@/schemas/pagination";
import { buildPaginationMeta, paginationOffset, type PaginatedResult } from "@/utils/pagination";
import { db } from "@/server/db/client";
import { statusIncidents, statusIncidentUpdates, statusIncidentComponents } from "@/db/schema";

export type AdminIncident = typeof statusIncidents.$inferSelect;
export type AdminIncidentUpdate = typeof statusIncidentUpdates.$inferSelect;

export type AdminIncidentSummary = Pick<
  AdminIncident,
  | "id"
  | "title"
  | "startedAt"
  | "resolvedAt"
  | "currentState"
  | "impact"
  | "isScheduled"
  | "isAutoOpened"
> & {
  componentNames: string[];
  componentCount: number;
};

export async function listAdminIncidents(
  options: { state?: "active" | "resolved"; page?: number; pageSize?: number } = {},
): Promise<PaginatedResult<AdminIncidentSummary>> {
  const { page, pageSize, state } = boundedPaginationOptions(options, 20, 100);
  const where =
    state === "resolved"
      ? isNotNull(statusIncidents.resolvedAt)
      : isNull(statusIncidents.resolvedAt);
  const [summary] = await db.select({ total: count() }).from(statusIncidents).where(where);
  const rows = await db
    .select({
      id: statusIncidents.id,
      title: statusIncidents.title,
      startedAt: statusIncidents.startedAt,
      resolvedAt: statusIncidents.resolvedAt,
      currentState: statusIncidents.currentState,
      impact: statusIncidents.impact,
      isScheduled: statusIncidents.isScheduled,
      isAutoOpened: statusIncidents.isAutoOpened,
      componentNames: sql<
        string[]
      >`ARRAY(SELECT c.name FROM status_incident_components l JOIN status_components c ON c.id=l.component_id WHERE l.incident_id=status_incidents.id ORDER BY c.name, c.id LIMIT 20)`,
      componentCount: sql<number>`(SELECT count(*)::int FROM status_incident_components l WHERE l.incident_id=status_incidents.id)`,
    })
    .from(statusIncidents)
    .where(where)
    .orderBy(desc(statusIncidents.startedAt), desc(statusIncidents.id))
    .limit(pageSize)
    .offset(paginationOffset(page, pageSize));
  return { data: rows, pagination: buildPaginationMeta(summary.total, page, pageSize) };
}

export type AdminIncidentDetail = {
  incident: AdminIncident;
  updates: AdminIncidentUpdate[];
  componentIds: string[];
};

export async function getAdminIncidentById(id: string): Promise<AdminIncidentDetail | null> {
  const [incident] = await db
    .select()
    .from(statusIncidents)
    .where(eq(statusIncidents.id, id))
    .limit(1);

  if (!incident) return null;

  const [updates, componentLinks] = await Promise.all([
    db
      .select()
      .from(statusIncidentUpdates)
      .where(eq(statusIncidentUpdates.incidentId, id))
      .orderBy(asc(statusIncidentUpdates.createdAt)),
    db
      .select({ componentId: statusIncidentComponents.componentId })
      .from(statusIncidentComponents)
      .where(eq(statusIncidentComponents.incidentId, id)),
  ]);

  return {
    incident,
    updates,
    componentIds: componentLinks.map((c) => c.componentId),
  };
}
