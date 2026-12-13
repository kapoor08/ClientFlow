-- Custom SQL migration file, put your code below! --
LOCK TABLE public.tasks,public.task_assignees IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
-- Preserve the union of historical ownership. Foreign/orphan ownership requires
-- explicit reconciliation; never silently discard it or grant cross-tenant access.
DO $$ BEGIN
 IF EXISTS (
   SELECT 1 FROM public.task_assignees a LEFT JOIN public.tasks t ON t.id=a.task_id
   WHERE t.id IS NULL OR NOT EXISTS (SELECT 1 FROM public.organization_memberships m
     WHERE m.organization_id=t.organization_id AND m.user_id=a.user_id)
 ) OR EXISTS (
   SELECT 1 FROM public.tasks t WHERE t.assignee_user_id IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM public.organization_memberships m WHERE m.organization_id=t.organization_id AND m.user_id=t.assignee_user_id)
 ) THEN RAISE EXCEPTION 'CF037_LEGACY_ASSIGNMENTS_REQUIRE_REVIEW'; END IF;
END $$;
--> statement-breakpoint
INSERT INTO public.task_assignees (id,task_id,user_id)
 SELECT gen_random_uuid()::text,id,assignee_user_id FROM public.tasks WHERE assignee_user_id IS NOT NULL
 ON CONFLICT (task_id,user_id) DO NOTHING;
--> statement-breakpoint
UPDATE public.tasks t SET assignee_user_id=(SELECT a.user_id FROM public.task_assignees a
 WHERE a.task_id=t.id ORDER BY a.created_at,a.user_id LIMIT 1)
 WHERE t.assignee_user_id IS NULL AND EXISTS (SELECT 1 FROM public.task_assignees a WHERE a.task_id=t.id);
--> statement-breakpoint
CREATE FUNCTION public.clientflow_task_primary_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.assignee_user_id IS NOT DISTINCT FROM OLD.assignee_user_id THEN RETURN NEW; END IF;
 IF NEW.assignee_user_id IS NULL THEN
   DELETE FROM public.task_assignees WHERE task_id=NEW.id;
 ELSIF NOT EXISTS (SELECT 1 FROM public.task_assignees WHERE task_id=NEW.id AND user_id=NEW.assignee_user_id) THEN
   -- The compatibility field designates a primary member; other members remain.
   INSERT INTO public.task_assignees (id,task_id,user_id) VALUES (gen_random_uuid()::text,NEW.id,NEW.assignee_user_id);
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER clientflow_task_primary_membership AFTER INSERT OR UPDATE OF assignee_user_id ON public.tasks
 FOR EACH ROW EXECUTE FUNCTION public.clientflow_task_primary_membership();
--> statement-breakpoint
CREATE FUNCTION public.clientflow_task_assignee_admission() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE org text;
BEGIN
 SELECT organization_id INTO org FROM public.tasks WHERE id=NEW.task_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CF036_TASK_NOT_FOUND'; END IF;
 PERFORM m.id FROM public.organization_memberships m JOIN public."user" u ON u.id=m.user_id
   WHERE m.organization_id=org AND m.user_id=NEW.user_id AND m.status='active'
     AND NOT u.is_suspended AND u.deleted_at IS NULL FOR SHARE OF m,u;
 IF NOT FOUND THEN RAISE EXCEPTION 'CF036_INVALID_ASSIGNEES'; END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER clientflow_task_assignee_admission BEFORE INSERT OR UPDATE ON public.task_assignees
 FOR EACH ROW EXECUTE FUNCTION public.clientflow_task_assignee_admission();
--> statement-breakpoint
CREATE FUNCTION public.clientflow_check_task_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE task_id_to_check text; primary_id text;
BEGIN
 IF TG_TABLE_NAME='tasks' THEN task_id_to_check:=NEW.id;
 ELSIF TG_OP='DELETE' THEN task_id_to_check:=OLD.task_id;
 ELSE task_id_to_check:=NEW.task_id;
 END IF;
 SELECT assignee_user_id INTO primary_id FROM public.tasks WHERE id=task_id_to_check FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF (primary_id IS NULL AND EXISTS (SELECT 1 FROM public.task_assignees WHERE task_id=task_id_to_check))
   OR (primary_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.task_assignees WHERE task_id=task_id_to_check AND user_id=primary_id))
 THEN RAISE EXCEPTION 'CF037_ASSIGNMENT_INVARIANT'; END IF;
 IF TG_TABLE_NAME='task_assignees' THEN
  IF TG_OP='UPDATE' THEN
   IF OLD.task_id<>NEW.task_id THEN
    SELECT assignee_user_id INTO primary_id FROM public.tasks WHERE id=OLD.task_id FOR UPDATE;
    IF FOUND AND ((primary_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.task_assignees WHERE task_id=OLD.task_id AND user_id=primary_id))
      OR (primary_id IS NULL AND EXISTS (SELECT 1 FROM public.task_assignees WHERE task_id=OLD.task_id)))
    THEN RAISE EXCEPTION 'CF037_ASSIGNMENT_INVARIANT'; END IF;
   END IF;
  END IF;
 END IF;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER clientflow_task_assignment_check AFTER INSERT OR UPDATE ON public.tasks
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.clientflow_check_task_assignment();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER clientflow_assignee_assignment_check AFTER INSERT OR UPDATE OR DELETE ON public.task_assignees
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.clientflow_check_task_assignment();
--> statement-breakpoint
DROP FUNCTION public.clientflow_replace_task_assignees(text,text,text,text[]);
--> statement-breakpoint
CREATE FUNCTION public.clientflow_replace_task_assignees(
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
  DELETE FROM public.task_assignees WHERE task_id=p_task;
  INSERT INTO public.task_assignees (id,task_id,user_id)
    SELECT gen_random_uuid()::text,p_task,id FROM unnest(v_ids) x(id);
  UPDATE public.tasks SET assignee_user_id=v_ids[1],updated_at=clock_timestamp() WHERE id=p_task;
  INSERT INTO public.task_audit_logs (id,organization_id,task_id,actor_user_id,action,old_values,new_values)
    VALUES (gen_random_uuid()::text,p_org,p_task,p_actor,'assignees.changed',
      jsonb_build_object('names',v_old),jsonb_build_object('names',v_new));
  RETURN jsonb_build_object('addedIds',to_jsonb(ARRAY(SELECT id FROM unnest(v_ids) x(id) WHERE NOT (id=ANY(v_old_ids)))));
END $$;
--> statement-breakpoint
-- Legacy primary edits promote/add a primary while preserving secondary members.
-- A null primary explicitly clears the entire assignment set.
CREATE FUNCTION public.clientflow_set_task_primary(p_org text,p_task text,p_actor text,p_primary text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE current_primary text; ids text[];
BEGIN
 SELECT assignee_user_id INTO current_primary FROM public.tasks
 WHERE id=p_task AND organization_id=p_org AND deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CF036_TASK_NOT_FOUND'; END IF;
 IF current_primary IS NOT DISTINCT FROM p_primary THEN RETURN jsonb_build_object('addedIds','[]'::jsonb); END IF;
 IF p_primary IS NULL THEN ids:=ARRAY[]::text[];
 ELSE
  SELECT ARRAY[p_primary] || coalesce(array_agg(user_id ORDER BY created_at,user_id),ARRAY[]::text[])
   INTO ids FROM public.task_assignees WHERE task_id=p_task AND user_id<>p_primary;
 END IF;
 RETURN public.clientflow_replace_task_assignees(p_org,p_task,p_actor,ids);
END $$;
