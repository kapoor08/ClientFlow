ALTER TABLE "file_upload_intents" ADD COLUMN "cleanup_token" text;
--> statement-breakpoint
-- A deletion receipt survives parent cascades and is committed before any
-- provider operation. Never synthesize ownership for unverified legacy rows.
CREATE FUNCTION public.clientflow_retire_project_file() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE public.file_upload_intents i SET state='deleting',
   cleanup_after=clock_timestamp() AT TIME ZONE 'UTC',cleanup_token=NULL,last_error=NULL
 WHERE i.id=OLD.upload_intent_id AND i.organization_id=OLD.organization_id
   AND i.project_id=OLD.project_id AND i.user_id=OLD.uploaded_by_user_id
   AND i.storage_key=OLD.storage_key AND i.resource_type=OLD.resource_type
   AND OLD.storage_provider='cloudinary' AND i.state='committed';
 PERFORM public.clientflow_domain_event(OLD.organization_id,'file',OLD.id,'file.deleted',
   jsonb_build_object('name',OLD.file_name,'projectId',OLD.project_id));
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER zz_clientflow_file_retire AFTER DELETE ON public.project_files
 FOR EACH ROW EXECUTE FUNCTION public.clientflow_retire_project_file();
--> statement-breakpoint
-- Recover receipts left by the previous provider-first deletion path (or
-- parent cascades). The worker independently validates exact owned UUID keys.
UPDATE public.file_upload_intents i SET state='deleting',
 cleanup_after=clock_timestamp() AT TIME ZONE 'UTC',last_error=NULL
 WHERE i.state='committed' AND i.resource_type IN ('image','video','raw')
 AND NOT EXISTS(SELECT 1 FROM public.project_files f WHERE f.upload_intent_id=i.id OR f.storage_key=i.storage_key);
