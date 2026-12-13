-- Custom SQL migration file, put your code below! --
-- One statement through Neon HTTP. No existing positions are rewritten on upgrade.
CREATE FUNCTION public.clientflow_reorder_tasks(p_org text,p_column text,p_ids text[],p_expected text[])
RETURNS void LANGUAGE plpgsql VOLATILE AS $$
DECLARE current_ids text[]; observed text[]; next_ids text[]:=ARRAY[]::text[]; task_id text; slot integer:=0;
BEGIN
 IF p_ids IS NULL OR p_expected IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 1000
   OR array_ndims(p_ids) IS DISTINCT FROM 1 OR array_lower(p_ids,1) IS DISTINCT FROM 1
   OR array_ndims(p_expected) IS DISTINCT FROM 1 OR array_lower(p_expected,1) IS DISTINCT FROM 1
   OR cardinality(p_expected)<>cardinality(p_ids)
   OR EXISTS (SELECT 1 FROM unnest(p_ids || p_expected) x WHERE x IS NULL OR length(x) NOT BETWEEN 1 AND 256 OR btrim(x)<>x)
   OR (SELECT count(DISTINCT x) FROM unnest(p_ids) x)<>cardinality(p_ids)
   OR (SELECT count(DISTINCT x) FROM unnest(p_expected) x)<>cardinality(p_expected)
   OR NOT (p_ids @> p_expected AND p_expected @> p_ids)
 THEN RAISE EXCEPTION 'CF039_INVALID_INPUT'; END IF;

 -- Serialize reorders of this physical tenant column before taking a fresh
 -- task snapshot. Project share locks exclude concurrent archival of the scope.
 PERFORM id FROM public.task_board_columns WHERE id=p_column AND organization_id=p_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CF039_COLUMN_UNAVAILABLE'; END IF;
 SELECT coalesce(array_agg(locked.id ORDER BY locked.position ASC NULLS LAST,locked.created_at DESC,locked.id),ARRAY[]::text[])
 INTO current_ids FROM (
   SELECT t.id,t.position,t.created_at FROM public.tasks t JOIN public.projects p ON p.id=t.project_id
   WHERE t.organization_id=p_org AND t.column_id=p_column AND t.deleted_at IS NULL AND t.parent_task_id IS NULL
     AND p.organization_id=p_org AND p.deleted_at IS NULL
   ORDER BY t.id FOR UPDATE OF t FOR SHARE OF p
 ) locked;
 SELECT coalesce(array_agg(x.id ORDER BY x.ordinality),ARRAY[]::text[]) INTO observed
   FROM unnest(current_ids) WITH ORDINALITY x(id,ordinality) WHERE x.id=ANY(p_expected);
 -- Missing, moved, deleted, hidden-parent and foreign IDs have the same response.
 IF observed IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'CF039_ORDER_CONFLICT'; END IF;

 -- A partial board view permutes its existing slots, preserving all other IDs.
 FOREACH task_id IN ARRAY current_ids LOOP
   IF task_id=ANY(p_ids) THEN slot:=slot+1; next_ids:=array_append(next_ids,p_ids[slot]);
   ELSE next_ids:=array_append(next_ids,task_id); END IF;
 END LOOP;
 UPDATE public.tasks t SET position=(x.ordinality-1)::integer,updated_at=clock_timestamp()
 FROM unnest(next_ids) WITH ORDINALITY x(id,ordinality)
 WHERE t.id=x.id AND t.organization_id=p_org AND t.column_id=p_column
   AND t.deleted_at IS NULL AND t.parent_task_id IS NULL;
END $$;
