-- CF-041: file success is independent of notification delivery.
-- Capture only new file rows; no historical backfill or provider calls.
CREATE FUNCTION public.clientflow_capture_project_file() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recipients text[]; project_name text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=NEW.organization_id) THEN RETURN NULL; END IF;
 SELECT name INTO project_name FROM public.projects
  WHERE id=NEW.project_id AND organization_id=NEW.organization_id;
 SELECT coalesce(array_agg(user_id),ARRAY[]::text[]) INTO recipients
  FROM public.organization_memberships WHERE organization_id=NEW.organization_id AND status='active';
 PERFORM public.clientflow_domain_event(NEW.organization_id,'file',NEW.id,'file.uploaded',
  jsonb_build_object('name',NEW.file_name,'projectId',NEW.project_id),
  recipients,'shared_file_uploaded','New file uploaded to "'||coalesce(project_name,'Project')||'"',
  '/projects/'||NEW.project_id,true,false);
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER zz_clientflow_file_capture AFTER INSERT ON public.project_files
 FOR EACH ROW EXECUTE FUNCTION public.clientflow_capture_project_file();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.clientflow_complete_domain_notification(delivery text,token text) RETURNS text LANGUAGE plpgsql AS $$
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
 IF allowed AND e.entity_type='file' THEN
  SELECT EXISTS(SELECT 1 FROM public.project_files f JOIN public.projects p ON p.id=f.project_id
   WHERE f.id=e.entity_id AND f.organization_id=e.organization_id
   AND p.organization_id=e.organization_id AND p.deleted_at IS NULL) INTO allowed;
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
