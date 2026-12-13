ALTER TABLE "file_upload_intents" ADD COLUMN "upload_protocol" text;--> statement-breakpoint
ALTER TABLE "file_upload_intents" ADD COLUMN "content_verified_at" timestamp;
--> statement-breakpoint
-- Comment FK checks hold KEY SHARE before quota admission. NO KEY UPDATE
-- serializes comment capture without upgrading across those FK locks.
CREATE OR REPLACE FUNCTION public.clientflow_capture_comment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c jsonb; t public.tasks%ROWTYPE; recipients text[]; mentioned text[]; snippet text; event text; BEGIN
 IF TG_OP='DELETE' THEN c:=to_jsonb(OLD); ELSE c:=to_jsonb(NEW); END IF;
 SELECT * INTO t FROM public.tasks WHERE id=c->>'task_id' FOR NO KEY UPDATE;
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
