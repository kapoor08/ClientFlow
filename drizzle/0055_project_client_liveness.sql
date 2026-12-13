-- CF-103: serialize project relationship admission with client archival.
-- Historical links remain intact when a client is archived after admission.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
SET LOCAL statement_timeout = '60s';
--> statement-breakpoint
CREATE FUNCTION public.clientflow_project_client_live() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  -- FOR KEY SHARE is insufficient: deleted_at changes take NO KEY UPDATE.
  -- SHARE conflicts with archival and is held until transaction completion.
  PERFORM 1 FROM public.clients c
    WHERE c.id=NEW.client_id AND c.organization_id=NEW.organization_id
      AND c.deleted_at IS NULL
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CF103_PROJECT_CLIENT_UNAVAILABLE';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER clientflow_project_client_live
BEFORE INSERT OR UPDATE OF client_id, organization_id, deleted_at ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.clientflow_project_client_live();
