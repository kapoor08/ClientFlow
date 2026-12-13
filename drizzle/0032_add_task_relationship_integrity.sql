-- CF-013: build referenced unique keys before adding composite foreign keys.
-- NOT VALID preserves historical rows for explicit review; new/changed references are enforced.
CREATE UNIQUE INDEX "projects_id_org_unique" ON "projects" USING btree ("id","organization_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "task_board_columns_id_org_unique" ON "task_board_columns" USING btree ("id","organization_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_id_org_project_unique" ON "tasks" USING btree ("id","organization_id","project_id");
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_org_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects"("id","organization_id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED NOT VALID;
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_column_org_fk" FOREIGN KEY ("column_id","organization_id") REFERENCES "public"."task_board_columns"("id","organization_id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED NOT VALID;
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_parent_project_org_fk" FOREIGN KEY ("parent_task_id","organization_id","project_id") REFERENCES "public"."tasks"("id","organization_id","project_id") ON DELETE no action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED NOT VALID;
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_not_own_parent" CHECK ("tasks"."parent_task_id" is null or "tasks"."parent_task_id" <> "tasks"."id") NOT VALID;
