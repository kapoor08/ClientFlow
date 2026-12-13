-- CF-053: validated tenant relationships. No legacy rewrite and no RLS toggle.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
SET LOCAL statement_timeout = '60s';
--> statement-breakpoint
-- Serialize preflight and constraint installation with writes. A busy database fails safely.
LOCK TABLE "client_notes", "clients", "invoices", "organization_current_subscriptions", "project_files", "project_members", "projects", "subscriptions", "task_attachments", "task_audit_logs", "task_comments", "tasks" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
DO $$
DECLARE invalid_links bigint;
BEGIN
  SELECT coalesce(sum(violations),0) INTO invalid_links FROM (
SELECT 'projects_client_org_fk' AS relationship, count(*) AS violations FROM "projects" child LEFT JOIN "clients" parent ON parent.id=child."client_id" AND parent.organization_id=child.organization_id WHERE child."client_id" IS NOT NULL AND parent.id IS NULL
UNION ALL
SELECT 'client_notes_client_org_fk' AS relationship, count(*) AS violations FROM "client_notes" child LEFT JOIN "clients" parent ON parent.id=child."client_id" AND parent.organization_id=child.organization_id WHERE child."client_id" IS NOT NULL AND parent.id IS NULL
UNION ALL
SELECT 'project_files_project_org_fk' AS relationship, count(*) AS violations FROM "project_files" child LEFT JOIN "projects" parent ON parent.id=child."project_id" AND parent.organization_id=child.organization_id WHERE child."project_id" IS NOT NULL AND parent.id IS NULL
UNION ALL
SELECT 'project_members_project_org_fk' AS relationship, count(*) AS violations FROM "project_members" child LEFT JOIN "projects" parent ON parent.id=child."project_id" AND parent.organization_id=child.organization_id WHERE child."project_id" IS NOT NULL AND parent.id IS NULL
UNION ALL
SELECT 'task_comments_task_org_fk' AS relationship, count(*) AS violations FROM "task_comments" child LEFT JOIN "tasks" parent ON parent.id=child."task_id" AND parent.organization_id=child.organization_id WHERE child."task_id" IS NOT NULL AND parent.id IS NULL
UNION ALL
SELECT 'task_attachments_task_org_fk' AS relationship, count(*) AS violations FROM "task_attachments" child LEFT JOIN "tasks" parent ON parent.id=child."task_id" AND parent.organization_id=child.organization_id WHERE child."task_id" IS NOT NULL AND parent.id IS NULL
UNION ALL
SELECT 'task_audit_logs_task_org_fk' AS relationship, count(*) AS violations FROM "task_audit_logs" child LEFT JOIN "tasks" parent ON parent.id=child."task_id" AND parent.organization_id=child.organization_id WHERE child."task_id" IS NOT NULL AND parent.id IS NULL
UNION ALL
SELECT 'current_subscriptions_subscription_org_fk' AS relationship, count(*) AS violations FROM "organization_current_subscriptions" child LEFT JOIN "subscriptions" parent ON parent.id=child."subscription_id" AND parent.organization_id=child.organization_id WHERE child."subscription_id" IS NOT NULL AND parent.id IS NULL
UNION ALL
SELECT 'invoices_subscription_org_fk' AS relationship, count(*) AS violations FROM "invoices" child LEFT JOIN "subscriptions" parent ON parent.id=child."subscription_id" AND parent.organization_id=child.organization_id WHERE child."subscription_id" IS NOT NULL AND parent.id IS NULL
  ) audit;
  IF invalid_links > 0 THEN
    RAISE EXCEPTION 'CF053_TENANT_RELATIONSHIP_PREFLIGHT: % invalid links; run scripts/sql/tenant-relationship-preflight.sql and repair deliberately', invalid_links;
  END IF;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_id_org_unique" ON "tasks" ("id","organization_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_id_org_unique" ON "subscriptions" ("id","organization_id");
--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_client_org_fk" FOREIGN KEY ("client_id","organization_id") REFERENCES "public"."clients" ("id","organization_id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE "client_notes" ADD CONSTRAINT "client_notes_client_org_fk" FOREIGN KEY ("client_id","organization_id") REFERENCES "public"."clients" ("id","organization_id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE "project_files" ADD CONSTRAINT "project_files_project_org_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects" ("id","organization_id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE "project_members" ADD CONSTRAINT "project_members_project_org_fk" FOREIGN KEY ("project_id","organization_id") REFERENCES "public"."projects" ("id","organization_id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_task_org_fk" FOREIGN KEY ("task_id","organization_id") REFERENCES "public"."tasks" ("id","organization_id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE "task_attachments" ADD CONSTRAINT "task_attachments_task_org_fk" FOREIGN KEY ("task_id","organization_id") REFERENCES "public"."tasks" ("id","organization_id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE "task_audit_logs" ADD CONSTRAINT "task_audit_logs_task_org_fk" FOREIGN KEY ("task_id","organization_id") REFERENCES "public"."tasks" ("id","organization_id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE "organization_current_subscriptions" ADD CONSTRAINT "current_subscriptions_subscription_org_fk" FOREIGN KEY ("subscription_id","organization_id") REFERENCES "public"."subscriptions" ("id","organization_id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_subscription_org_fk" FOREIGN KEY ("subscription_id","organization_id") REFERENCES "public"."subscriptions" ("id","organization_id") ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED;
