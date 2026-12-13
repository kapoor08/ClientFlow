-- Read-only CF-013 deployment audit. Review/repair affected rows before VALIDATE CONSTRAINT.
SELECT 'project_tenant' AS violation, count(*) AS rows
FROM tasks t LEFT JOIN projects p ON p.id = t.project_id AND p.organization_id = t.organization_id
WHERE p.id IS NULL
UNION ALL
SELECT 'column_tenant', count(*)
FROM tasks t LEFT JOIN task_board_columns c ON c.id = t.column_id AND c.organization_id = t.organization_id
WHERE t.column_id IS NOT NULL AND c.id IS NULL
UNION ALL
SELECT 'parent_project_tenant', count(*)
FROM tasks t LEFT JOIN tasks p ON p.id = t.parent_task_id AND p.organization_id = t.organization_id AND p.project_id = t.project_id
WHERE t.parent_task_id IS NOT NULL AND p.id IS NULL
UNION ALL
SELECT 'self_parent', count(*) FROM tasks WHERE parent_task_id = id;

-- Active-assignment checks are application policy, not foreign keys. Inactive historical
-- assignees may be legitimate after a later membership revocation; do not delete them blindly.
SELECT 'primary_assignee_without_membership' AS violation, count(*) AS rows
FROM tasks t LEFT JOIN organization_memberships m ON m.organization_id = t.organization_id AND m.user_id = t.assignee_user_id
WHERE t.assignee_user_id IS NOT NULL AND m.id IS NULL
UNION ALL
SELECT 'additional_assignee_without_membership', count(*)
FROM task_assignees a JOIN tasks t ON t.id = a.task_id
LEFT JOIN organization_memberships m ON m.organization_id = t.organization_id AND m.user_id = a.user_id
WHERE m.id IS NULL;

SELECT conname, convalidated FROM pg_constraint
WHERE conrelid = 'tasks'::regclass
AND conname IN ('tasks_project_org_fk', 'tasks_column_org_fk', 'tasks_parent_project_org_fk', 'tasks_not_own_parent');
