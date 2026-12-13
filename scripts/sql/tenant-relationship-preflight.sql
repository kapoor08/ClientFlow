-- Read-only CF-053 audit. Zero violations required; no historical rows are rewritten.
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
SELECT 'invoices_subscription_org_fk' AS relationship, count(*) AS violations FROM "invoices" child LEFT JOIN "subscriptions" parent ON parent.id=child."subscription_id" AND parent.organization_id=child.organization_id WHERE child."subscription_id" IS NOT NULL AND parent.id IS NULL;
