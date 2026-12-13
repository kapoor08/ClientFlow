-- CF-040: commit domain audit and per-destination delivery intents with every mutation.
-- No historical backfill or provider calls. Worker scheduling is configured separately.
CREATE TABLE "domain_deliveries" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"event_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"kind" text NOT NULL,
	"destination_id" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"claim_token" text,
	"lease_expires_at" timestamp with time zone,
	"last_error" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "domain_deliveries_state_valid" CHECK ("domain_deliveries"."state" in ('pending','processing','delivered','skipped','dead')),
	CONSTRAINT "domain_deliveries_kind_valid" CHECK ("domain_deliveries"."kind" in ('webhook','notification','email','slack','push','analytics')),
	CONSTRAINT "domain_deliveries_attempts_valid" CHECK ("domain_deliveries"."attempts" between 0 and 12),
	CONSTRAINT "domain_deliveries_claim_valid" CHECK (("domain_deliveries"."state"='processing') = ("domain_deliveries"."claim_token" is not null and "domain_deliveries"."lease_expires_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "domain_events" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"organization_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"version" integer NOT NULL,
	"event_type" text NOT NULL,
	"actor_user_id" text,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "domain_events_version_positive" CHECK ("domain_events"."version">0)
);
--> statement-breakpoint
ALTER TABLE "domain_deliveries" ADD CONSTRAINT "domain_deliveries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "domain_deliveries_destination_unique" ON "domain_deliveries" USING btree ("event_id","kind","destination_id");--> statement-breakpoint
CREATE INDEX "domain_deliveries_due_idx" ON "domain_deliveries" USING btree ("state","available_at");--> statement-breakpoint
CREATE UNIQUE INDEX "domain_events_aggregate_version_unique" ON "domain_events" USING btree ("organization_id","entity_type","entity_id","version");--> statement-breakpoint
CREATE INDEX "domain_events_retention_idx" ON "domain_events" USING btree ("created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "domain_events_id_org_unique" ON "domain_events" USING btree ("id","organization_id");
--> statement-breakpoint
ALTER TABLE "domain_deliveries" ADD CONSTRAINT "domain_deliveries_event_org_fk" FOREIGN KEY ("event_id","organization_id") REFERENCES "public"."domain_events"("id","organization_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "domain_event_heads" (
	"organization_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "domain_event_heads_organization_id_entity_type_entity_id_pk" PRIMARY KEY("organization_id","entity_type","entity_id"),
	CONSTRAINT "domain_event_heads_version_positive" CHECK ("domain_event_heads"."version">0)
);
--> statement-breakpoint
ALTER TABLE "domain_event_heads" ADD CONSTRAINT "domain_event_heads_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.clientflow_replace_task_assignees(
  p_org text, p_task text, p_actor text, p_ids text[]
) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  v_project text;
  v_ids text[];
  v_old jsonb;
  v_old_ids text[];
  v_new jsonb;
  v_count integer;
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids)>500 OR EXISTS (
    SELECT 1 FROM unnest(p_ids) x WHERE x IS NULL OR length(x) NOT BETWEEN 1 AND 256 OR btrim(x)<>x
  ) THEN RAISE EXCEPTION 'CF036_INVALID_ASSIGNEES'; END IF;
  SELECT coalesce(array_agg(id ORDER BY position), ARRAY[]::text[]) INTO v_ids
  FROM (SELECT id,min(position) position FROM unnest(p_ids) WITH ORDINALITY x(id,position) GROUP BY id) d;

  -- Serialize before reading the predecessor, using fresh READ COMMITTED
  -- snapshots inside this VOLATILE function after any lock wait.
  SELECT project_id INTO v_project FROM public.tasks
    WHERE id=p_task AND organization_id=p_org AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CF036_TASK_NOT_FOUND'; END IF;
  PERFORM 1 FROM public.projects
    WHERE id=v_project AND organization_id=p_org AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CF036_TASK_NOT_FOUND'; END IF;

  -- Eligibility remains stable through commit, including status and user flags.
  PERFORM m.id FROM public.organization_memberships m JOIN public."user" u ON u.id=m.user_id
    WHERE m.organization_id=p_org AND m.status='active' AND m.user_id=ANY(v_ids)
      AND NOT u.is_suspended AND u.deleted_at IS NULL
    ORDER BY u.id,m.id FOR SHARE OF m,u;
  -- Count exactly the rows locked above, not a new snapshot that could include
  -- a concurrent activation whose row was never locked.
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count<>cardinality(v_ids) THEN RAISE EXCEPTION 'CF036_INVALID_ASSIGNEES'; END IF;

  SELECT coalesce(jsonb_agg(coalesce(u.name,a.user_id) ORDER BY a.created_at,a.id),'[]'::jsonb)
    INTO v_old FROM public.task_assignees a LEFT JOIN public."user" u ON u.id=a.user_id WHERE a.task_id=p_task;
  SELECT coalesce(jsonb_agg(coalesce(u.name,x.id) ORDER BY x.position),'[]'::jsonb)
    INTO v_new FROM unnest(v_ids) WITH ORDINALITY x(id,position) JOIN public."user" u ON u.id=x.id;

  SELECT coalesce(array_agg(user_id),ARRAY[]::text[]) INTO v_old_ids FROM public.task_assignees WHERE task_id=p_task;
  DELETE FROM public.task_assignees WHERE task_id=p_task AND NOT (user_id=ANY(v_ids));
  INSERT INTO public.task_assignees (id,task_id,user_id)
    SELECT gen_random_uuid()::text,p_task,id FROM unnest(v_ids) x(id) WHERE NOT EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id=p_task AND a.user_id=x.id);
  UPDATE public.tasks SET assignee_user_id=v_ids[1],updated_at=clock_timestamp() WHERE id=p_task;
  INSERT INTO public.task_audit_logs (id,organization_id,task_id,actor_user_id,action,old_values,new_values)
    VALUES (gen_random_uuid()::text,p_org,p_task,p_actor,'assignees.changed',
      jsonb_build_object('names',v_old),jsonb_build_object('names',v_new));
  RETURN jsonb_build_object('addedIds',to_jsonb(ARRAY(SELECT id FROM unnest(v_ids) x(id) WHERE NOT (id=ANY(v_old_ids)))));
END $$;

--> statement-breakpoint
CREATE FUNCTION public.clientflow_domain_event(org text,entity text,entity_id text,event text,payload jsonb,
 recipients text[] DEFAULT ARRAY[]::text[],notification_key text DEFAULT NULL,notification_title text DEFAULT NULL,
 action_url text DEFAULT NULL,mail boolean DEFAULT false,slack boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql VOLATILE AS $$
DECLARE eid text:=gen_random_uuid()::text; actor text:=nullif(current_setting('clientflow.actor_user_id',true),''); ver integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=org) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('clientflow:domain:'||org||':'||entity||':'||entity_id,0));
 INSERT INTO public.domain_event_heads(organization_id,entity_type,entity_id,version) VALUES(org,entity,entity_id,1)
 ON CONFLICT ON CONSTRAINT domain_event_heads_organization_id_entity_type_entity_id_pk DO UPDATE SET version=public.domain_event_heads.version+1 RETURNING version INTO ver;
 INSERT INTO public.domain_events(id,organization_id,entity_type,entity_id,version,event_type,actor_user_id,payload)
 VALUES(eid,org,entity,entity_id,ver,event,actor,payload||jsonb_build_object('schemaVersion',1,
  'notificationKey',notification_key,'notificationTitle',notification_title,'actionUrl',action_url));
 INSERT INTO public.audit_logs(id,organization_id,actor_user_id,action,entity_type,entity_id,metadata)
 VALUES(eid,org,actor,event,entity,entity_id,jsonb_build_object('eventId',eid,'version',ver,'name',payload->>'name','status',payload->>'status'));
 IF event=ANY(ARRAY['client.created','client.updated','project.created','project.updated','project.deleted','task.created','task.updated','task.completed']) THEN
  INSERT INTO public.domain_deliveries(event_id,organization_id,kind,destination_id)
   SELECT eid,org,'webhook',h.id FROM public.outbound_webhooks h WHERE h.organization_id=org AND h.is_active AND h.events @> jsonb_build_array(event);
 END IF;
 IF notification_key IS NOT NULL THEN
  INSERT INTO public.domain_deliveries(event_id,organization_id,kind,destination_id)
   SELECT eid,org,k.kind,m.user_id FROM public.organization_memberships m JOIN public."user" u ON u.id=m.user_id
   CROSS JOIN (SELECT 'notification' kind UNION ALL SELECT 'email' WHERE mail) k
   WHERE m.organization_id=org AND m.status='active' AND m.user_id=ANY(recipients) AND NOT u.is_suspended AND u.deleted_at IS NULL;
  INSERT INTO public.domain_deliveries(event_id,organization_id,kind,destination_id)
   SELECT eid,org,'push',s.id FROM public.push_subscriptions s JOIN public.organization_memberships m ON m.user_id=s.user_id AND m.organization_id=org
   JOIN public."user" u ON u.id=s.user_id WHERE s.organization_id=org AND m.status='active' AND s.user_id=ANY(recipients) AND NOT u.is_suspended AND u.deleted_at IS NULL;
 END IF;
 IF slack THEN
  INSERT INTO public.domain_deliveries(event_id,organization_id,kind,destination_id)
   SELECT eid,org,'slack',i.id FROM public.org_integrations i WHERE i.organization_id=org AND i.provider='slack' AND i.enabled;
 END IF;
 IF event='project.created' AND (SELECT count(*) FROM public.projects WHERE organization_id=org)=1 THEN
  INSERT INTO public.domain_deliveries(event_id,organization_id,kind,destination_id) VALUES(eid,org,'analytics',org);
 END IF;
 RETURN eid;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_domain_activity(org text,task text,action text,old_values jsonb,new_values jsonb) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.tasks WHERE id=task) THEN
 INSERT INTO public.task_audit_logs(id,organization_id,task_id,actor_user_id,action,old_values,new_values)
 VALUES(gen_random_uuid()::text,org,task,nullif(current_setting('clientflow.actor_user_id',true),''),action,old_values,new_values);
 END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_capture_domain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n jsonb; o jsonb:='{}'::jsonb; org text; entity text; event text; recipients text[]:=ARRAY[]::text[];
 actor text:=nullif(current_setting('clientflow.actor_user_id',true),''); payload jsonb; key text; title text; url text;
 k text; action text; old_value jsonb; new_value jsonb;
BEGIN
 IF TG_OP='DELETE' THEN n:=to_jsonb(OLD); ELSE n:=to_jsonb(NEW); END IF;
 IF TG_OP<>'INSERT' THEN o:=to_jsonb(OLD); END IF;
 org:=n->>'organization_id'; entity:=CASE TG_TABLE_NAME WHEN 'clients' THEN 'client' WHEN 'projects' THEN 'project' ELSE 'task' END;
 IF NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=org) THEN RETURN NULL; END IF;
 -- Ignore ordering/timestamp-only writes and true no-op updates.
 IF TG_OP='UPDATE' AND (n-ARRAY['updated_at','position','last_overdue_notified_at']) IS NOT DISTINCT FROM (o-ARRAY['updated_at','position','last_overdue_notified_at']) THEN RETURN NULL; END IF;
 IF TG_OP='INSERT' THEN event:=entity||'.created';
 ELSIF TG_OP='DELETE' OR (o->>'deleted_at' IS NULL AND n->>'deleted_at' IS NOT NULL) THEN event:=entity||'.deleted';
 ELSIF o->>'deleted_at' IS NOT NULL AND n->>'deleted_at' IS NULL THEN event:=entity||'.restored';
 ELSE event:=entity||'.updated'; END IF;
 payload:=jsonb_build_object('name',coalesce(n->>'name',n->>'title'),'status',n->>'status','previousStatus',o->>'status',
  'projectId',n->>'project_id','clientId',n->>'client_id','refNumber',n->>'ref_number','dueDate',n->>'due_date',
  'columnId',n->>'column_id','previousColumnId',o->>'column_id','parentTaskId',n->>'parent_task_id');
 url:=CASE entity WHEN 'task' THEN '/tasks?task='||coalesce(n->>'ref_number',n->>'id') WHEN 'client' THEN '/clients/'||(n->>'id') ELSE '/projects/'||(n->>'id') END;
 IF entity IN ('client','project') AND event IN (entity||'.created',entity||'.updated') THEN
  SELECT coalesce(array_agg(user_id),ARRAY[]::text[]) INTO recipients FROM public.organization_memberships WHERE organization_id=org AND status='active';
  key:=CASE WHEN event='client.created' THEN 'client_created' WHEN event='client.updated' THEN 'client_status_changed'
    WHEN event='project.created' THEN 'project_created' WHEN n->>'status'='completed' THEN 'project_completed' ELSE 'project_updated' END;
  title:=CASE WHEN event LIKE '%.created' THEN 'New '||entity||': ' ELSE initcap(entity)||' updated: ' END || (payload->>'name');
 ELSIF entity='task' AND TG_OP='UPDATE' AND n->>'status' IS DISTINCT FROM o->>'status' AND event='task.updated' THEN
  SELECT coalesce(array_agg(user_id),ARRAY[]::text[]) INTO recipients FROM public.task_assignees WHERE task_id=n->>'id' AND user_id IS DISTINCT FROM actor;
  key:='task_status_changed'; title:='Task status changed: '||CASE n->>'status' WHEN 'todo' THEN 'To Do' ELSE initcap(replace(n->>'status','_',' ')) END;
 END IF;
 PERFORM public.clientflow_domain_event(org,entity,n->>'id',event,payload,recipients,key,title,url,key IS NOT NULL,entity='task' AND n->>'parent_task_id' IS NULL);
 IF entity='task' THEN
  IF TG_OP='INSERT' THEN
   IF n->>'parent_task_id' IS NULL THEN PERFORM public.clientflow_domain_activity(org,n->>'id','task.created',NULL,jsonb_build_object('title',n->>'title'));
   ELSE PERFORM public.clientflow_domain_activity(org,n->>'parent_task_id','subtask.added',NULL,jsonb_build_object('title',n->>'title')); END IF;
  ELSIF event='task.deleted' THEN
   IF n->>'parent_task_id' IS NOT NULL THEN PERFORM public.clientflow_domain_activity(org,n->>'parent_task_id','subtask.deleted',jsonb_build_object('title',n->>'title'),NULL); END IF;
  ELSIF TG_OP='UPDATE' THEN
   FOREACH k IN ARRAY ARRAY['title','status','priority','description','due_date','estimate_minutes','column_id','tags','assignee_user_id'] LOOP
    IF n->k IS NOT DISTINCT FROM o->k THEN CONTINUE; END IF;
    action:=CASE k WHEN 'title' THEN 'title.changed' WHEN 'status' THEN 'status.changed' WHEN 'priority' THEN 'priority.changed'
     WHEN 'description' THEN 'description.changed' WHEN 'due_date' THEN 'dueDate.changed' WHEN 'estimate_minutes' THEN 'estimate.changed'
     WHEN 'column_id' THEN 'column.moved' WHEN 'tags' THEN 'tags.changed' ELSE 'assignee.changed' END;
    old_value:=jsonb_build_object('label',coalesce(o->>k,'None')); new_value:=jsonb_build_object('label',coalesce(n->>k,'None'));
    IF k='status' THEN
      old_value:=jsonb_build_object('label',CASE o->>k WHEN 'todo' THEN 'To Do' ELSE initcap(replace(o->>k,'_',' ')) END);
      new_value:=jsonb_build_object('label',CASE n->>k WHEN 'todo' THEN 'To Do' ELSE initcap(replace(n->>k,'_',' ')) END);
    ELSIF k='due_date' THEN
      old_value:=jsonb_build_object('label',coalesce(to_char((o->>k)::timestamp,'Mon FMDD'),'None'));
      new_value:=jsonb_build_object('label',coalesce(to_char((n->>k)::timestamp,'Mon FMDD'),'None'));
    ELSIF k='description' THEN old_value:=jsonb_build_object('hadContent',coalesce(o->>k,'')<>''); new_value:=jsonb_build_object('hadContent',coalesce(n->>k,'')<>'');
    ELSIF k='estimate_minutes' THEN old_value:=jsonb_build_object('minutes',o->k); new_value:=jsonb_build_object('minutes',n->k);
    ELSIF k='tags' THEN
      old_value:=jsonb_build_object('removed',coalesce((SELECT jsonb_agg(tag ORDER BY tag) FROM (SELECT jsonb_array_elements_text(o->k) tag EXCEPT SELECT jsonb_array_elements_text(n->k)) removed),'[]'::jsonb));
      new_value:=jsonb_build_object('added',coalesce((SELECT jsonb_agg(tag ORDER BY tag) FROM (SELECT jsonb_array_elements_text(n->k) tag EXCEPT SELECT jsonb_array_elements_text(o->k)) added),'[]'::jsonb));
    ELSIF k='column_id' THEN
      SELECT jsonb_build_object('columnId',o->k,'name',(SELECT name FROM public.task_board_columns WHERE id=o->>k)) INTO old_value;
      SELECT jsonb_build_object('columnId',n->k,'name',(SELECT name FROM public.task_board_columns WHERE id=n->>k)) INTO new_value;
    ELSIF k='assignee_user_id' THEN
      old_value:=jsonb_build_object('userId',o->k,'name',(SELECT name FROM public."user" WHERE id=o->>k));
      new_value:=jsonb_build_object('userId',n->k,'name',(SELECT name FROM public."user" WHERE id=n->>k));
    END IF;
    PERFORM public.clientflow_domain_activity(org,n->>'id',action,old_value,new_value);
   END LOOP;
   IF n->>'parent_task_id' IS NOT NULL AND n->>'status' IS DISTINCT FROM o->>'status' THEN
    PERFORM public.clientflow_domain_activity(org,n->>'parent_task_id',CASE WHEN n->>'status'='done' THEN 'subtask.completed' ELSE 'subtask.reopened' END,NULL,jsonb_build_object('title',n->>'title'));
   END IF;
   IF n->>'status'='done' AND o->>'status' IS DISTINCT FROM 'done' THEN
    PERFORM public.clientflow_domain_event(org,'task',n->>'id','task.completed',payload);
   END IF;
  END IF;
 END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER zz_clientflow_domain_capture AFTER INSERT OR UPDATE OR DELETE ON public.clients FOR EACH ROW EXECUTE FUNCTION public.clientflow_capture_domain();
--> statement-breakpoint
CREATE TRIGGER zz_clientflow_domain_capture AFTER INSERT OR UPDATE OR DELETE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.clientflow_capture_domain();
--> statement-breakpoint
CREATE TRIGGER zz_clientflow_domain_capture AFTER INSERT OR UPDATE OR DELETE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.clientflow_capture_domain();
--> statement-breakpoint
CREATE FUNCTION public.clientflow_capture_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE t public.tasks%ROWTYPE; actor text:=nullif(current_setting('clientflow.actor_user_id',true),''); BEGIN
 SELECT * INTO t FROM public.tasks WHERE id=NEW.task_id;
 IF NOT FOUND OR t.deleted_at IS NOT NULL OR NEW.user_id IS NOT DISTINCT FROM actor THEN RETURN NULL; END IF;
 PERFORM public.clientflow_domain_event(t.organization_id,'task',t.id,'task.assigned',jsonb_build_object('name',t.title,'projectId',t.project_id,'refNumber',t.ref_number),
 ARRAY[NEW.user_id],'task_assigned','Task assigned to you','/tasks?task='||coalesce(t.ref_number,t.id),true,false);
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER zz_clientflow_assignment_capture AFTER INSERT ON public.task_assignees FOR EACH ROW EXECUTE FUNCTION public.clientflow_capture_assignment();
--> statement-breakpoint
CREATE FUNCTION public.clientflow_capture_comment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c jsonb; t public.tasks%ROWTYPE; recipients text[]; mentioned text[]; snippet text; event text; BEGIN
 IF TG_OP='DELETE' THEN c:=to_jsonb(OLD); ELSE c:=to_jsonb(NEW); END IF;
 SELECT * INTO t FROM public.tasks WHERE id=c->>'task_id' FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=t.organization_id) THEN RETURN NULL; END IF;
 IF TG_OP='INSERT' THEN event:='comment.added';
 ELSIF TG_OP='DELETE' OR c->>'deleted_at' IS NOT NULL THEN event:='comment.deleted';
 ELSE event:='comment.updated'; END IF;
 IF TG_OP='UPDATE' AND NEW.body IS NOT DISTINCT FROM OLD.body AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at THEN RETURN NULL; END IF;
 snippet:=left(regexp_replace(regexp_replace(coalesce(c->>'body',''),'<[^>]+>',' ','g'),'\s+',' ','g'),200);
 PERFORM public.clientflow_domain_activity(t.organization_id,t.id,event,NULL,jsonb_build_object('commentId',c->>'id'));
 IF TG_OP='INSERT' THEN
  SELECT coalesce(array_agg(user_id),ARRAY[]::text[]) INTO recipients FROM public.task_assignees WHERE task_id=t.id AND user_id<>c->>'author_user_id';
  PERFORM public.clientflow_domain_event(t.organization_id,'task',t.id,'task.comment_added',jsonb_build_object('name',t.title,'projectId',t.project_id,'snippet',snippet,'commentId',c->>'id'),
   recipients,'task_comment_added','New comment on your task','/tasks?task='||coalesce(t.ref_number,t.id),true,true);
  SELECT coalesce(array_agg(DISTINCT m[1]),ARRAY[]::text[]) INTO mentioned FROM regexp_matches(c->>'body','data-id="([^"]+)"','g') m WHERE m[1]<>c->>'author_user_id';
  IF cardinality(mentioned)>0 THEN
   PERFORM public.clientflow_domain_event(t.organization_id,'task',t.id,'task.mentioned',jsonb_build_object('name',t.title,'projectId',t.project_id,'snippet',snippet),
    mentioned,'task_mentioned','You were mentioned in a task','/tasks?task='||coalesce(t.ref_number,t.id),true,false);
  END IF;
 ELSE PERFORM public.clientflow_domain_event(t.organization_id,'task',t.id,'task.'||event,jsonb_build_object('name',t.title,'commentId',c->>'id'));
 END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER zz_clientflow_comment_capture AFTER INSERT OR UPDATE OR DELETE ON public.task_comments FOR EACH ROW EXECUTE FUNCTION public.clientflow_capture_comment();
--> statement-breakpoint
CREATE FUNCTION public.clientflow_complete_domain_notification(delivery text,token text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE d public.domain_deliveries%ROWTYPE; e public.domain_events%ROWTYPE; allowed boolean; BEGIN
 SELECT * INTO d FROM public.domain_deliveries WHERE id=delivery AND kind='notification' AND state='processing'
   AND claim_token=token AND lease_expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN 'stale'; END IF;
 SELECT * INTO e FROM public.domain_events WHERE id=d.event_id AND organization_id=d.organization_id;
 SELECT EXISTS(SELECT 1 FROM public.organizations o JOIN public.organization_memberships m ON m.organization_id=o.id
  JOIN public."user" u ON u.id=m.user_id WHERE o.id=d.organization_id AND o.status='active' AND m.status='active'
  AND u.id=d.destination_id AND NOT u.is_suspended AND u.deleted_at IS NULL
  AND NOT EXISTS(SELECT 1 FROM public.notification_preferences p WHERE p.organization_id=o.id AND p.user_id=u.id
   AND p.event_key=e.payload->>'notificationKey' AND NOT p.in_app_enabled)) INTO allowed;
 IF allowed AND e.entity_type='task' THEN
  SELECT EXISTS(SELECT 1 FROM public.tasks t JOIN public.projects p ON p.id=t.project_id WHERE t.id=e.entity_id
   AND t.organization_id=e.organization_id AND t.deleted_at IS NULL AND p.organization_id=e.organization_id AND p.deleted_at IS NULL
   AND (e.event_type='task.mentioned' OR EXISTS(SELECT 1 FROM public.task_assignees a WHERE a.task_id=t.id AND a.user_id=d.destination_id))) INTO allowed;
 END IF;
 IF allowed THEN
  INSERT INTO public.notifications(id,organization_id,user_id,type,title,body,action_url,data)
  VALUES(d.id,d.organization_id,d.destination_id,e.payload->>'notificationKey',e.payload->>'notificationTitle',
   coalesce(e.payload->>'snippet',e.payload->>'name'),e.payload->>'actionUrl',jsonb_build_object('eventId',e.id,'deliveryId',d.id,'version',e.version))
  ON CONFLICT(id) DO NOTHING;
 END IF;
 UPDATE public.domain_deliveries SET state=CASE WHEN allowed THEN 'delivered' ELSE 'skipped' END,
  completed_at=clock_timestamp(),claim_token=NULL,lease_expires_at=NULL,last_error=NULL WHERE id=d.id;
 RETURN CASE WHEN allowed THEN 'delivered' ELSE 'skipped' END;
END $$;
