CREATE TABLE "task_attachment_upload_intents" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"task_id" text NOT NULL,
	"user_id" text NOT NULL,
	"storage_key" text NOT NULL,
	"resource_type" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"content_verified_at" timestamp,
	"verified_url" text,
	"verified_mime" text,
	"verified_bytes" integer,
	"expires_at" timestamp NOT NULL,
	"cleanup_after" timestamp NOT NULL,
	"cleanup_token" text,
	"last_error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "task_attachment_intents_resource_valid" CHECK ("task_attachment_upload_intents"."resource_type" in ('image','video','raw')),
	CONSTRAINT "task_attachment_intents_state_valid" CHECK ("task_attachment_upload_intents"."state" in ('pending','committed','cleanup','deleting','cleaned'))
);
--> statement-breakpoint
ALTER TABLE "task_attachments" ADD COLUMN "upload_intent_id" text;--> statement-breakpoint
ALTER TABLE "task_attachments" ADD COLUMN "resource_type" text;--> statement-breakpoint
CREATE UNIQUE INDEX "task_attachment_intents_key_unique" ON "task_attachment_upload_intents" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "task_attachment_intents_cleanup_idx" ON "task_attachment_upload_intents" USING btree ("state","cleanup_after");--> statement-breakpoint
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_upload_intent_id_task_attachment_upload_intents_id_fk" FOREIGN KEY ("upload_intent_id") REFERENCES "public"."task_attachment_upload_intents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "task_attachments_intent_unique" ON "task_attachments" USING btree ("upload_intent_id");--> statement-breakpoint
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_resource_valid" CHECK ("task_attachments"."resource_type" in ('image','video','raw'));
--> statement-breakpoint
CREATE FUNCTION public.clientflow_task_upload_access(org text, task text, actor text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM public.tasks t
    JOIN public.projects p ON p.id=t.project_id AND p.organization_id=t.organization_id AND p.deleted_at IS NULL
    JOIN public.organizations o ON o.id=t.organization_id AND o.status='active'
    JOIN public.organization_memberships m ON m.organization_id=o.id AND m.user_id=actor AND m.status='active'
    JOIN public."user" u ON u.id=m.user_id AND u.is_suspended=false AND u.deleted_at IS NULL AND u.deletion_scheduled_at IS NULL
    WHERE t.id=task AND t.organization_id=org AND t.deleted_at IS NULL
    FOR SHARE OF t,p,o,m,u;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CF104_UPLOAD_UNAVAILABLE'; END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.clientflow_task_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE base text; suffix text;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF ROW(NEW.id,NEW.organization_id,NEW.task_id,NEW.user_id,NEW.storage_key,NEW.resource_type)
       IS DISTINCT FROM ROW(OLD.id,OLD.organization_id,OLD.task_id,OLD.user_id,OLD.storage_key,OLD.resource_type) THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CF104_UPLOAD_UNAVAILABLE';
    END IF;
    IF OLD.state<>'pending' AND ROW(NEW.content_verified_at,NEW.verified_url,NEW.verified_mime,NEW.verified_bytes)
       IS DISTINCT FROM ROW(OLD.content_verified_at,OLD.verified_url,OLD.verified_mime,OLD.verified_bytes) THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CF104_UPLOAD_UNAVAILABLE';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    OR NEW.organization_id !~ '^[a-zA-Z0-9_-]+$' OR length(NEW.organization_id)>256
    OR NEW.task_id !~ '^[a-zA-Z0-9_-]+$' OR length(NEW.task_id)>256
    OR NEW.state<>'pending' THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CF104_UPLOAD_UNAVAILABLE'; END IF;
  base := 'clientflow/'||NEW.organization_id||'/tasks/'||NEW.task_id||'/'||NEW.id;
  suffix := substr(NEW.storage_key,length(base)+1);
  IF left(NEW.storage_key,length(base))<>base OR
    (NEW.resource_type='raw' AND suffix !~ '^\.[a-zA-Z0-9]{1,16}$') OR
    (NEW.resource_type<>'raw' AND suffix<>'') THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CF104_UPLOAD_UNAVAILABLE';
  END IF;
  PERFORM public.clientflow_task_upload_access(NEW.organization_id,NEW.task_id,NEW.user_id);
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER clientflow_task_receipt_guard BEFORE INSERT OR UPDATE ON public.task_attachment_upload_intents
FOR EACH ROW EXECUTE FUNCTION public.clientflow_task_receipt_guard();
--> statement-breakpoint
CREATE FUNCTION public.clientflow_bind_task_attachment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE receipt public.task_attachment_upload_intents%ROWTYPE;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF ROW(NEW.organization_id,NEW.task_id,NEW.uploaded_by_user_id,NEW.storage_provider,NEW.storage_key,NEW.upload_intent_id,NEW.resource_type,NEW.storage_url,NEW.mime_type,NEW.size_bytes)
      IS DISTINCT FROM ROW(OLD.organization_id,OLD.task_id,OLD.uploaded_by_user_id,OLD.storage_provider,OLD.storage_key,OLD.upload_intent_id,OLD.resource_type,OLD.storage_url,OLD.mime_type,OLD.size_bytes) THEN
      RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CF104_UPLOAD_UNAVAILABLE';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO receipt FROM public.task_attachment_upload_intents WHERE id=NEW.upload_intent_id FOR UPDATE;
  IF NOT FOUND OR receipt.state<>'pending' OR receipt.expires_at<=(clock_timestamp() at time zone 'UTC')
    OR receipt.content_verified_at IS NULL OR receipt.verified_bytes IS NULL OR receipt.verified_url IS NULL OR receipt.verified_mime IS NULL
    OR receipt.verified_bytes<=0 OR receipt.verified_bytes>4194304
    OR NEW.storage_provider<>'cloudinary'
    OR ROW(NEW.organization_id,NEW.task_id,NEW.uploaded_by_user_id,NEW.storage_key,NEW.resource_type,NEW.storage_url,NEW.mime_type,NEW.size_bytes)
      IS DISTINCT FROM ROW(receipt.organization_id,receipt.task_id,receipt.user_id,receipt.storage_key,receipt.resource_type,receipt.verified_url,receipt.verified_mime,receipt.verified_bytes)
    OR coalesce(current_setting('clientflow.actor_user_id',true),'')<>receipt.user_id THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='CF104_UPLOAD_UNAVAILABLE';
  END IF;
  PERFORM public.clientflow_task_upload_access(NEW.organization_id,NEW.task_id,NEW.uploaded_by_user_id);
  UPDATE public.task_attachment_upload_intents SET state='committed',cleanup_token=NULL WHERE id=receipt.id;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER clientflow_bind_task_attachment BEFORE INSERT OR UPDATE ON public.task_attachments
FOR EACH ROW EXECUTE FUNCTION public.clientflow_bind_task_attachment();
--> statement-breakpoint
CREATE FUNCTION public.clientflow_task_attachment_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE record_org text; record_task text; record_id text; record_name text;
BEGIN
  IF TG_OP='DELETE' THEN
    UPDATE public.task_attachment_upload_intents SET state='deleting',cleanup_token=NULL,
      cleanup_after=clock_timestamp() at time zone 'UTC',last_error=NULL
      WHERE id=OLD.upload_intent_id AND organization_id=OLD.organization_id AND task_id=OLD.task_id
        AND user_id=OLD.uploaded_by_user_id AND storage_key=OLD.storage_key
        AND resource_type=OLD.resource_type AND state='committed' AND OLD.storage_provider='cloudinary';
    record_org:=OLD.organization_id; record_task:=OLD.task_id; record_id:=OLD.id; record_name:=OLD.file_name;
  ELSE
    record_org:=NEW.organization_id; record_task:=NEW.task_id; record_id:=NEW.id; record_name:=NEW.file_name;
  END IF;
  IF EXISTS(SELECT 1 FROM public.tasks WHERE id=record_task AND organization_id=record_org) THEN
    INSERT INTO public.task_audit_logs(id,organization_id,task_id,actor_user_id,action,old_values,new_values)
      VALUES(gen_random_uuid()::text,record_org,record_task,nullif(current_setting('clientflow.actor_user_id',true),''),
        CASE WHEN TG_OP='DELETE' THEN 'attachment.deleted' ELSE 'attachment.added' END,
        CASE WHEN TG_OP='DELETE' THEN jsonb_build_object('fileName',record_name,'attachmentId',record_id) ELSE NULL END,
        CASE WHEN TG_OP='INSERT' THEN jsonb_build_object('fileName',record_name,'attachmentId',record_id) ELSE NULL END);
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER clientflow_task_attachment_lifecycle AFTER INSERT OR DELETE ON public.task_attachments
FOR EACH ROW EXECUTE FUNCTION public.clientflow_task_attachment_lifecycle();
