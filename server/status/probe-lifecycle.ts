import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { statusComponents, statusCheckResults } from "@/db/schema";
import type { ProbeConfig, ComponentState } from "@/db/schemas/status";
import type { ProbeResult } from "./probe";

export type LifecycleChange = {
  incidentId: string;
  slug: string;
  state: "investigating" | "monitoring" | "resolved";
  updateId: string;
  body: string;
  kind: "opened" | "updated" | "resolved";
};

/** All writers acquire this transaction lock before reading state. The following
 * statements therefore see committed preceding cycles under READ COMMITTED.
 * No network/provider work happens while this short status transaction is held. */
export async function recordProbeResult(
  component: { id: string; probeConfig: ProbeConfig },
  result: ProbeResult,
  checkedAt = new Date(),
): Promise<{ state: ComponentState; changes: LifecycleChange[] }> {
  const id = crypto.randomUUID();
  const stamp = checkedAt.toISOString();
  const results = await db.batch([
    db.execute(sql`select pg_advisory_xact_lock(783159204)`),
    db.execute(sql`select id from status_components order by id for no key update`),
    db.execute(sql`insert into ${statusCheckResults} (id,component_id,checked_at,success,latency_ms,http_status,error)
      select ${id},c.id,${stamp}::timestamp,${result.success},${result.latencyMs},${result.httpStatus ?? null},${result.error ?? null}
      from ${statusComponents} c where c.id=${component.id} and c.is_active
      and c.probe_config=${JSON.stringify(component.probeConfig)}::jsonb`),
    db.execute(sql`with recent as materialized (
        select success,checked_at,id from status_check_results where component_id=${component.id}
        order by checked_at desc,id desc limit 5
      ), derived as (
        select case
          when exists(select 1 from status_incident_components l join status_incidents i on i.id=l.incident_id
            where l.component_id=${component.id} and i.is_scheduled and i.resolved_at is null
              and i.scheduled_for<=timezone('UTC',now()) and i.scheduled_until>=timezone('UTC',now())) then 'maintenance'
          when not exists(select 1 from recent) or (select max(checked_at) from recent)<timezone('UTC',now())-interval '180 seconds'
            or (select max(checked_at) from recent)>timezone('UTC',now())+interval '5 seconds' then 'unknown'
          when (select count(*)=3 and bool_and(not success) from (select success from recent order by checked_at desc,id desc limit 3) r) then 'outage'
          when exists(select 1 from recent where not success) then 'degraded'
          else 'operational' end as state
      ) update status_components c set current_state=d.state,
        state_updated_at=case when c.current_state<>d.state then timezone('UTC',now()) else c.state_updated_at end,
        updated_at=timezone('UTC',now()) from derived d where c.id=${component.id}
        and exists(select 1 from status_check_results where id=${id}) returning c.current_state as state`),
    db.execute(sql`with opened as (
        insert into status_incidents (id,slug,title,started_at,current_state,impact,is_scheduled,is_auto_opened)
        select gen_random_uuid()::text,'auto-'||c.slug||'-'||floor(extract(epoch from c.state_updated_at))::text,
          'Outage on '||c.name,c.state_updated_at,'investigating','major',false,true
        from status_components c where c.id=${component.id} and c.is_active and c.current_state='outage'
          and c.auto_open_incident_after_min>0
          and c.state_updated_at<=timezone('UTC',now())-make_interval(mins=>c.auto_open_incident_after_min)
          and exists(select 1 from status_check_results where id=${id})
          and not exists(select 1 from status_incident_components l join status_incidents i on i.id=l.incident_id
            where l.component_id=c.id and i.resolved_at is null)
        on conflict (slug) do nothing returning id,slug
      ), linked as (
        insert into status_incident_components(incident_id,component_id)
        select id,${component.id} from opened returning incident_id
      ), posted as (
        insert into status_incident_updates(id,incident_id,body,state_at_post)
        select gen_random_uuid()::text,id,'An automated check detected a sustained service outage.','investigating'
        from opened returning id,incident_id,body
      ) select o.id as "incidentId",o.slug,'investigating' as state,p.id as "updateId",p.body,'opened' as kind
        from opened o join posted p on p.incident_id=o.id join linked l on l.incident_id=o.id`),
    db.execute(sql`with health as (
      select i.id,i.current_state,c.is_active,c.current_state as component_state,
        r.latest,r.latest_success,r.monitoring,r.recovered
      from status_incidents i join status_incident_components l on l.incident_id=i.id
      join status_components c on c.id=l.component_id
      left join lateral (
        with recent as (
          select success,checked_at,id,row_number() over(order by checked_at desc,id desc) as n,
            checked_at-lead(checked_at) over(order by checked_at desc,id desc) as gap
          from status_check_results where component_id=c.id and checked_at>=i.started_at
          order by checked_at desc,id desc limit 5
        ) select max(checked_at) as latest,bool_and(success) filter(where n=1) as latest_success,
          count(*) filter(where n<=3)=3 and bool_and(success) filter(where n<=3)
            and max(checked_at)-min(checked_at) filter(where n<=3)>=interval '120 seconds'
            and max(gap) filter(where n<3)<=interval '180 seconds' as monitoring,
          count(*)=5 and bool_and(success) and max(checked_at)-min(checked_at)>=interval '240 seconds'
            and max(gap) filter(where n<5)<=interval '180 seconds' as recovered from recent
      ) r on true
      where i.is_auto_opened and not i.automation_paused and not i.is_scheduled and i.resolved_at is null
        and i.current_state in ('investigating','monitoring')
        and exists(select 1 from status_incident_components trigger_link where trigger_link.incident_id=i.id and trigger_link.component_id=${component.id})
        and exists(select 1 from status_check_results where id=${id})
    ), targets as (
      select id,current_state,case
        when bool_and(coalesce(is_active and component_state='operational' and recovered
          and latest between timezone('UTC',now())-interval '180 seconds' and timezone('UTC',now())+interval '5 seconds',false)) then 'resolved'
        when current_state='investigating' and bool_and(coalesce(is_active and component_state<>'maintenance' and monitoring
          and latest between timezone('UTC',now())-interval '180 seconds' and timezone('UTC',now())+interval '5 seconds',false)) then 'monitoring'
        when current_state='monitoring' and bool_or(coalesce(is_active and component_state<>'maintenance' and not latest_success
          and latest between timezone('UTC',now())-interval '180 seconds' and timezone('UTC',now())+interval '5 seconds',false)) then 'investigating'
        end as next_state from health group by id,current_state
    ), changed as (
      update status_incidents i set current_state=t.next_state,updated_at=timezone('UTC',now()),
        resolved_at=case when t.next_state='resolved' then timezone('UTC',now()) else null end
      from targets t where i.id=t.id and t.next_state is not null and t.next_state<>i.current_state
        and i.current_state=t.current_state and i.resolved_at is null and not i.automation_paused
        and i.is_auto_opened and not i.is_scheduled
      returning i.id,i.slug,i.current_state
    ), posted as (
      insert into status_incident_updates(id,incident_id,body,state_at_post)
      select gen_random_uuid()::text,id,case current_state
        when 'resolved' then 'Automated checks confirm sustained recovery for all affected services.'
        when 'monitoring' then 'Automated checks indicate recovery. Monitoring for sustained stability.'
        else 'Automated checks detected renewed failures. Recovery is not yet confirmed.' end,current_state
      from changed returning id,incident_id,body
    ) select c.id as "incidentId",c.slug,c.current_state as state,p.id as "updateId",p.body,
      case when c.current_state='resolved' then 'resolved' else 'updated' end as kind
      from changed c join posted p on p.incident_id=c.id`),
  ]);
  return {
    state: (results[3].rows[0]?.state as ComponentState | undefined) ?? "unknown",
    changes: [...results[4].rows, ...results[5].rows] as LifecycleChange[],
  };
}
