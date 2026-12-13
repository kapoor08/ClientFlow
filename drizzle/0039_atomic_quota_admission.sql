CREATE TABLE "file_upload_intents" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"user_id" text NOT NULL,
	"storage_key" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp NOT NULL,
	"cleanup_after" timestamp NOT NULL,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_files" ADD COLUMN "upload_intent_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "file_upload_intents_storage_key_unique" ON "file_upload_intents" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "file_upload_intents_pending_idx" ON "file_upload_intents" USING btree ("organization_id","state","expires_at");--> statement-breakpoint
CREATE INDEX "file_upload_intents_cleanup_idx" ON "file_upload_intents" USING btree ("state","cleanup_after");--> statement-breakpoint
ALTER TABLE "project_files" ADD CONSTRAINT "project_files_upload_intent_id_file_upload_intents_id_fk" FOREIGN KEY ("upload_intent_id") REFERENCES "public"."file_upload_intents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_files_upload_intent_unique" ON "project_files" USING btree ("upload_intent_id");
--> statement-breakpoint
-- Policy mirrors config/plan-limits.ts; integration parity checks require a
-- migration whenever those limits change. Functions run as the invoking role.
CREATE FUNCTION public.clientflow_quota_limit(plan_code text, feature text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN plan_code IN ('professional','enterprise') THEN NULL
 WHEN plan_code='starter' THEN CASE feature
   WHEN 'clients' THEN 15 WHEN 'projects' THEN 10 WHEN 'team_members' THEN 5
   WHEN 'files_per_project' THEN 15 WHEN 'tasks_created' THEN 100
   WHEN 'comments_created' THEN 200 WHEN 'files_uploaded' THEN 50 ELSE 0 END
 ELSE CASE feature
   WHEN 'clients' THEN 5 WHEN 'projects' THEN 3 WHEN 'team_members' THEN 2
   WHEN 'files_per_project' THEN 5 WHEN 'tasks_created' THEN 20
   WHEN 'comments_created' THEN 30 WHEN 'files_uploaded' THEN 10 ELSE 0 END END
$$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_org_quota(org text, feature text) RETURNS integer
LANGUAGE sql VOLATILE AS $$
 SELECT public.clientflow_quota_limit((SELECT p.code FROM public.organization_current_subscriptions c
 JOIN public.subscriptions s ON s.id=c.subscription_id AND s.organization_id=org
 JOIN public.plans p ON p.id=s.plan_id WHERE c.organization_id=org LIMIT 1),feature)
$$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_check_quota(org text, feature text, used bigint, inclusive boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql VOLATILE AS $$
DECLARE cap integer;
BEGIN
 cap:=public.clientflow_org_quota(org,feature);
 IF cap IS NOT NULL AND (used>cap OR (NOT inclusive AND used=cap)) THEN
   RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF031_QUOTA_EXCEEDED',
     DETAIL=json_build_object('featureKey',feature,'limit',cap,'current',used)::text;
 END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_record_monthly(org text, feature text, reserved bigint DEFAULT 0)
RETURNS void LANGUAGE plpgsql VOLATILE AS $$
DECLARE month_start timestamp; cap integer; used integer; written integer;
BEGIN
 month_start:=date_trunc('month',statement_timestamp() AT TIME ZONE 'UTC');
 SELECT used_value INTO used FROM public.usage_counters
  WHERE organization_id=org AND feature_key=feature AND period_start=month_start;
 used:=coalesce(used,0);
 PERFORM public.clientflow_check_quota(org,feature,used+reserved);
 cap:=public.clientflow_org_quota(org,feature);
 INSERT INTO public.usage_counters(id,organization_id,feature_key,period_start,period_end,used_value)
 VALUES(gen_random_uuid()::text,org,feature,month_start,month_start+interval '1 month',1)
 ON CONFLICT(organization_id,feature_key,period_start) DO UPDATE
 SET used_value=usage_counters.used_value+1,updated_at=clock_timestamp() AT TIME ZONE 'UTC'
 WHERE cap IS NULL OR usage_counters.used_value+reserved<cap
 RETURNING used_value INTO written;
 IF written IS NULL THEN
   SELECT used_value INTO used FROM public.usage_counters WHERE organization_id=org AND feature_key=feature AND period_start=month_start;
   PERFORM public.clientflow_check_quota(org,feature,coalesce(used,0)+reserved);
   RAISE EXCEPTION 'CF031_MONTHLY_ADMISSION_UNAVAILABLE';
 END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_admit_domain_row() RETURNS trigger
LANGUAGE plpgsql VOLATILE AS $$
DECLARE org text; n bigint; pending bigint; used integer; feature text; intent public.file_upload_intents%ROWTYPE;
BEGIN
 org:=NEW.organization_id;
 IF TG_TABLE_NAME IN ('clients','projects') THEN
   IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
   IF TG_OP='UPDATE' THEN
     IF OLD.deleted_at IS NULL AND OLD.organization_id=org THEN RETURN NEW; END IF;
   END IF;
 ELSIF TG_TABLE_NAME='organization_memberships' THEN
   IF NEW.status<>'active' THEN RETURN NEW; END IF;
   IF TG_OP='UPDATE' THEN
     IF OLD.status='active' AND OLD.organization_id=org THEN RETURN NEW; END IF;
   END IF;
 END IF;
 -- Transaction-scoped lock is acquired inside the mutating statement/batch.
 -- VOLATILE SPI queries below take fresh snapshots after waiting for the lock.
 PERFORM pg_advisory_xact_lock(hashtextextended('clientflow:quota:'||org,0));
 CASE TG_TABLE_NAME
 WHEN 'clients' THEN
   IF public.clientflow_org_quota(org,'clients') IS NOT NULL THEN
     SELECT count(*) INTO n FROM public.clients WHERE organization_id=org AND deleted_at IS NULL;
     PERFORM public.clientflow_check_quota(org,'clients',n,true);
   END IF;
 WHEN 'projects' THEN
   IF public.clientflow_org_quota(org,'projects') IS NOT NULL THEN
     SELECT count(*) INTO n FROM public.projects WHERE organization_id=org AND deleted_at IS NULL;
     PERFORM public.clientflow_check_quota(org,'projects',n,true);
   END IF;
 WHEN 'organization_memberships' THEN
   IF public.clientflow_org_quota(org,'team_members') IS NOT NULL THEN
     SELECT count(*) INTO n FROM public.organization_memberships WHERE organization_id=org AND status='active';
     PERFORM public.clientflow_check_quota(org,'team_members',n,true);
   END IF;
 WHEN 'tasks' THEN
   PERFORM public.clientflow_record_monthly(org,'tasks_created');
 WHEN 'task_comments' THEN
   PERFORM public.clientflow_record_monthly(org,'comments_created');
 WHEN 'file_upload_intents' THEN
   IF NEW.state<>'pending' OR NOT EXISTS(SELECT 1 FROM public.projects WHERE id=NEW.project_id AND organization_id=org AND deleted_at IS NULL) THEN
     RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF031_INVALID_UPLOAD_INTENT';
   END IF;
   SELECT count(*) INTO pending FROM public.file_upload_intents WHERE organization_id=org AND project_id=NEW.project_id AND state='pending' AND expires_at>clock_timestamp() AT TIME ZONE 'UTC';
   SELECT count(*) INTO n FROM public.project_files WHERE organization_id=org AND project_id=NEW.project_id;
   PERFORM public.clientflow_check_quota(org,'files_per_project',n+pending,true);
   SELECT count(*) INTO pending FROM public.file_upload_intents WHERE organization_id=org AND state='pending' AND expires_at>clock_timestamp() AT TIME ZONE 'UTC';
   SELECT used_value INTO used FROM public.usage_counters WHERE organization_id=org AND feature_key='files_uploaded' AND period_start=date_trunc('month',statement_timestamp() AT TIME ZONE 'UTC');
   PERFORM public.clientflow_check_quota(org,'files_uploaded',coalesce(used,0)+pending,true);
 WHEN 'project_files' THEN
   IF NOT EXISTS(SELECT 1 FROM public.projects WHERE id=NEW.project_id AND organization_id=org AND deleted_at IS NULL) THEN
     RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF031_INVALID_UPLOAD_INTENT';
   END IF;
   SELECT * INTO intent FROM public.file_upload_intents WHERE id=NEW.upload_intent_id AND organization_id=org AND project_id=NEW.project_id
     AND user_id=NEW.uploaded_by_user_id AND storage_key=NEW.storage_key AND state='pending'
     AND expires_at>clock_timestamp() AT TIME ZONE 'UTC' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='CF031_INVALID_UPLOAD_INTENT'; END IF;
   UPDATE public.file_upload_intents SET state='committed',last_error=NULL WHERE id=intent.id;
   SELECT count(*) INTO pending FROM public.file_upload_intents WHERE organization_id=org AND project_id=NEW.project_id AND state='pending' AND expires_at>clock_timestamp() AT TIME ZONE 'UTC';
   SELECT count(*) INTO n FROM public.project_files WHERE organization_id=org AND project_id=NEW.project_id;
   PERFORM public.clientflow_check_quota(org,'files_per_project',n+pending,true);
   SELECT count(*) INTO pending FROM public.file_upload_intents WHERE organization_id=org AND state='pending' AND expires_at>clock_timestamp() AT TIME ZONE 'UTC';
   PERFORM public.clientflow_record_monthly(org,'files_uploaded',pending);
 ELSE RAISE EXCEPTION 'CF031_UNKNOWN_ADMISSION_RESOURCE';
 END CASE;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER clientflow_clients_quota AFTER INSERT OR UPDATE OF organization_id,deleted_at ON public.clients
 FOR EACH ROW EXECUTE FUNCTION public.clientflow_admit_domain_row();
--> statement-breakpoint
CREATE TRIGGER clientflow_projects_quota AFTER INSERT OR UPDATE OF organization_id,deleted_at ON public.projects
 FOR EACH ROW EXECUTE FUNCTION public.clientflow_admit_domain_row();
--> statement-breakpoint
CREATE TRIGGER clientflow_members_quota AFTER INSERT OR UPDATE OF organization_id,status ON public.organization_memberships
 FOR EACH ROW EXECUTE FUNCTION public.clientflow_admit_domain_row();
--> statement-breakpoint
CREATE TRIGGER clientflow_tasks_quota AFTER INSERT ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.clientflow_admit_domain_row();
--> statement-breakpoint
CREATE TRIGGER clientflow_comments_quota AFTER INSERT ON public.task_comments FOR EACH ROW EXECUTE FUNCTION public.clientflow_admit_domain_row();
--> statement-breakpoint
CREATE TRIGGER clientflow_upload_intents_quota AFTER INSERT ON public.file_upload_intents FOR EACH ROW EXECUTE FUNCTION public.clientflow_admit_domain_row();
--> statement-breakpoint
CREATE TRIGGER clientflow_files_quota AFTER INSERT ON public.project_files FOR EACH ROW EXECUTE FUNCTION public.clientflow_admit_domain_row();

