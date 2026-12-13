import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { domainDeliveries } from "@/db/schema";
import { dispatchDomainDelivery, PermanentDeliveryError } from "./dispatch";

export type DomainDelivery = {
  id: string;
  eventId: string;
  organizationId: string;
  kind: string;
  destinationId: string;
  claimToken: string;
  attempts: number;
  entityType: string;
  entityId: string;
  eventType: string;
  version: number;
  actorUserId: string | null;
  occurredAt: string;
  payload: Record<string, unknown>;
};

export async function claimDomainDelivery(): Promise<DomainDelivery | undefined> {
  await db.execute(sql`update domain_deliveries set state='dead',claim_token=null,lease_expires_at=null,
    completed_at=clock_timestamp(),last_error='Retry budget exhausted.' where attempts>=12
    and (state='pending' or (state='processing' and lease_expires_at<=clock_timestamp()))`);
  const result = await db.execute(sql`with candidate as (
    select d.id from domain_deliveries d join domain_events e on e.id=d.event_id and e.organization_id=d.organization_id
    where d.attempts<12 and ((d.state='pending' and d.available_at<=clock_timestamp())
      or (d.state='processing' and d.lease_expires_at<=clock_timestamp()))
    and not exists(select 1 from domain_deliveries earlier join domain_events prior on prior.id=earlier.event_id
      where earlier.organization_id=d.organization_id and earlier.kind=d.kind and earlier.destination_id=d.destination_id
      and prior.entity_type=e.entity_type and prior.entity_id=e.entity_id and prior.version<e.version
      and earlier.state in ('pending','processing'))
    order by e.created_at,e.version,d.id limit 1 for update of d skip locked
  ), owned as (
    update domain_deliveries d set state='processing',attempts=attempts+1,claim_token=gen_random_uuid()::text,
      lease_expires_at=clock_timestamp()+interval '5 minutes',last_error=null from candidate c where d.id=c.id returning d.*
  ) select o.id,o.event_id as "eventId",o.organization_id as "organizationId",o.kind,o.destination_id as "destinationId",
    o.claim_token as "claimToken",o.attempts,e.entity_type as "entityType",e.entity_id as "entityId",e.event_type as "eventType",
    e.version,e.actor_user_id as "actorUserId",to_char(e.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "occurredAt",e.payload
    from owned o join domain_events e on e.id=o.event_id and e.organization_id=o.organization_id`);
  return result.rows[0] as DomainDelivery | undefined;
}
const owned = (job: DomainDelivery) =>
  and(
    eq(domainDeliveries.id, job.id),
    eq(domainDeliveries.claimToken, job.claimToken),
    eq(domainDeliveries.state, "processing"),
    sql`${domainDeliveries.leaseExpiresAt}>clock_timestamp()`,
  );
export async function finishDomainDelivery(job: DomainDelivery, state: "delivered" | "skipped") {
  const rows = await db
    .update(domainDeliveries)
    .set({
      state,
      claimToken: null,
      leaseExpiresAt: null,
      completedAt: sql`clock_timestamp()`,
      lastError: null,
    })
    .where(owned(job))
    .returning({ id: domainDeliveries.id });
  return rows.length === 1;
}
export async function failDomainDelivery(job: DomainDelivery, permanent = false) {
  const dead = permanent || job.attempts >= 12;
  await db
    .update(domainDeliveries)
    .set({
      state: dead ? "dead" : "pending",
      claimToken: null,
      leaseExpiresAt: null,
      availableAt: sql`clock_timestamp()+make_interval(secs=>least(3600,15*power(2,${job.attempts}-1))::integer)`,
      completedAt: dead ? sql`clock_timestamp()` : null,
      lastError: dead ? "Delivery requires operator review." : "Delivery failed; retry scheduled.",
    })
    .where(owned(job));
}
export async function drainDomainOutbox(
  limit = 5,
  dispatch: typeof dispatchDomainDelivery = dispatchDomainDelivery,
) {
  const result = { claimed: 0, delivered: 0, skipped: 0, failed: 0, stale: 0 };
  const start = Date.now();
  for (let i = 0; i < Math.min(20, Math.max(1, limit)) && Date.now() - start < 40000; i++) {
    const job = await claimDomainDelivery();
    if (!job) break;
    result.claimed++;
    try {
      const state = await dispatch(job);
      if ((await finishDomainDelivery(job, state)) || job.kind === "notification") result[state]++;
      else result.stale++;
    } catch (error) {
      await failDomainDelivery(job, error instanceof PermanentDeliveryError);
      result.failed++;
    }
  }
  return result;
}
export async function pruneDomainOutbox() {
  const result = await db.execute(sql`delete from domain_events e where e.id in (
    select old.id from domain_events old where old.created_at<clock_timestamp()-interval '90 days'
    and not exists(select 1 from domain_deliveries d where d.event_id=old.id and d.state in ('pending','processing'))
    order by old.created_at limit 500)`);
  return { deleted: result.rowCount };
}
