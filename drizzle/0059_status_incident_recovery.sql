ALTER TABLE "status_incidents" ADD COLUMN "automation_paused" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE status_incidents i SET automation_paused=true WHERE i.is_auto_opened AND EXISTS (SELECT 1 FROM status_incident_updates u WHERE u.incident_id=i.id AND u.posted_by_user_id IS NOT NULL);
