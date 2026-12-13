-- CF-016: 0032 supplies the referenced composite unique keys.
-- Preserve historical rows for review; enforce future relationships at commit.
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_project_org_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects"("id","organization_id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED NOT VALID;
--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_task_project_org_fk" FOREIGN KEY ("task_id","organization_id","project_id") REFERENCES "public"."tasks"("id","organization_id","project_id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED NOT VALID;
--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_positive_minutes" CHECK ("time_entries"."minutes" > 0) NOT VALID;
