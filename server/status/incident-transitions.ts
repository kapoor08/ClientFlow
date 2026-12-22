import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { statusIncidents, statusIncidentUpdates } from "@/db/schema";
import type { IncidentState } from "@/db/schemas/status";

/** State and timeline change together; concurrent resolution prevents a later update. */
export async function transitionOpenIncident(input: {
  incidentId: string;
  state: IncidentState;
  body: string;
  userId: string;
}): Promise<string | null> {
  const now = new Date().toISOString();
  const result = await db.execute<{ slug: string }>(sql`
    with changed as (
      update ${statusIncidents}
      set current_state = ${input.state}, updated_at = ${now}, automation_paused = true,
          resolved_at = case when ${input.state} = 'resolved' then ${now}::timestamp else resolved_at end
      where ${statusIncidents.id} = ${input.incidentId} and ${statusIncidents.resolvedAt} is null
      returning id, slug
    ), posted as (
      insert into ${statusIncidentUpdates} (id, incident_id, body, state_at_post, posted_by_user_id)
      select ${crypto.randomUUID()}, changed.id, ${input.body}, ${input.state}, ${input.userId}
      from changed returning incident_id
    )
    select changed.slug from changed join posted on posted.incident_id = changed.id
  `);
  return result.rows[0]?.slug ?? null;
}
