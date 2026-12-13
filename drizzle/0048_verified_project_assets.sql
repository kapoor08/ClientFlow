ALTER TABLE "file_upload_intents" ADD COLUMN "resource_type" text;--> statement-breakpoint
ALTER TABLE "project_files" ADD COLUMN "resource_type" text;--> statement-breakpoint
ALTER TABLE "file_upload_intents" ADD CONSTRAINT "file_upload_intents_resource_type_valid" CHECK ("file_upload_intents"."resource_type" in ('image','video','raw'));--> statement-breakpoint
ALTER TABLE "project_files" ADD CONSTRAINT "project_files_resource_type_valid" CHECK ("project_files"."resource_type" in ('image','video','raw'));