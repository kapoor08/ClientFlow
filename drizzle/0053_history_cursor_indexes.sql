-- CF-055: bounded cursor-history traversal with deterministic timestamp/id order.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
SET LOCAL statement_timeout = '60s';
--> statement-breakpoint
CREATE INDEX "task_comments_history_idx" ON "task_comments" ("organization_id" ASC,"task_id" ASC,"created_at" DESC,"id" DESC) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX "task_audit_history_idx" ON "task_audit_logs" ("organization_id" ASC,"task_id" ASC,"created_at" DESC,"id" DESC);
--> statement-breakpoint
CREATE INDEX "time_entries_project_history_idx" ON "time_entries" ("organization_id" ASC,"project_id" ASC,"logged_at" DESC,"id" DESC);
--> statement-breakpoint
CREATE INDEX "time_entries_task_history_idx" ON "time_entries" ("organization_id" ASC,"task_id" ASC,"logged_at" DESC,"id" DESC);
--> statement-breakpoint
CREATE INDEX "support_tickets_history_idx" ON "support_tickets" ("organization_id" ASC,"created_at" DESC,"id" DESC);
--> statement-breakpoint
CREATE INDEX "support_messages_history_idx" ON "support_ticket_messages" ("ticket_id" ASC,"created_at" DESC,"id" DESC);
--> statement-breakpoint
CREATE INDEX "support_messages_public_history_idx" ON "support_ticket_messages" ("ticket_id" ASC,"created_at" DESC,"id" DESC) WHERE is_internal = false;
--> statement-breakpoint
CREATE INDEX "support_events_history_idx" ON "support_ticket_events" ("ticket_id" ASC,"created_at" DESC,"id" DESC);
