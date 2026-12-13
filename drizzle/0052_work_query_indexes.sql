-- CF-054: measured tenant list/filter/count paths; transactional index rollout.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
SET LOCAL statement_timeout = '60s';
--> statement-breakpoint
CREATE INDEX "cf054_clients_live_updated_idx" ON "clients" ("organization_id" ASC,"updated_at" DESC,"name" ASC,"id" ASC) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX "cf054_clients_live_status_updated_idx" ON "clients" ("organization_id" ASC,"status" ASC,"updated_at" DESC,"name" ASC,"id" ASC) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX "cf054_projects_live_updated_idx" ON "projects" ("organization_id" ASC,"updated_at" DESC,"name" ASC,"id" ASC) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX "cf054_projects_live_status_updated_idx" ON "projects" ("organization_id" ASC,"status" ASC,"updated_at" DESC,"name" ASC,"id" ASC) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX "cf054_projects_live_client_idx" ON "projects" ("organization_id" ASC,"client_id" ASC) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX "cf054_tasks_live_board_idx" ON "tasks" ("organization_id" ASC,"position" ASC,"created_at" DESC,"id" ASC) WHERE deleted_at IS NULL AND parent_task_id IS NULL;
--> statement-breakpoint
CREATE INDEX "cf054_tasks_live_status_board_idx" ON "tasks" ("organization_id" ASC,"status" ASC,"position" ASC,"created_at" DESC,"id" ASC) WHERE deleted_at IS NULL AND parent_task_id IS NULL;
--> statement-breakpoint
CREATE INDEX "cf054_tasks_live_project_board_idx" ON "tasks" ("organization_id" ASC,"project_id" ASC,"position" ASC,"created_at" DESC,"id" ASC) WHERE deleted_at IS NULL AND parent_task_id IS NULL;
--> statement-breakpoint
CREATE INDEX "cf054_task_attachments_org_task_idx" ON "task_attachments" ("organization_id" ASC,"task_id" ASC);
--> statement-breakpoint
CREATE INDEX "cf054_files_org_created_idx" ON "project_files" ("organization_id" ASC,"created_at" DESC,"id" ASC);
--> statement-breakpoint
CREATE INDEX "cf054_files_org_project_created_idx" ON "project_files" ("organization_id" ASC,"project_id" ASC,"created_at" DESC,"id" ASC);
