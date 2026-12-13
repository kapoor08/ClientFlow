-- Custom SQL migration file, put your code below! --
-- Invoker rights; no existing rows change.
CREATE FUNCTION public.clientflow_replace_task_assignees(
  p_org text, p_task text, p_actor text, p_ids text[]
) RETURNS void LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  v_project text;
  v_ids text[];
  v_old jsonb;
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

  DELETE FROM public.task_assignees WHERE task_id=p_task;
  INSERT INTO public.task_assignees (id,task_id,user_id)
    SELECT gen_random_uuid()::text,p_task,id FROM unnest(v_ids) x(id);
  UPDATE public.tasks SET assignee_user_id=v_ids[1],updated_at=clock_timestamp() WHERE id=p_task;
  INSERT INTO public.task_audit_logs (id,organization_id,task_id,actor_user_id,action,old_values,new_values)
    VALUES (gen_random_uuid()::text,p_org,p_task,p_actor,'assignees.changed',
      jsonb_build_object('names',v_old),jsonb_build_object('names',v_new));
END $$;
