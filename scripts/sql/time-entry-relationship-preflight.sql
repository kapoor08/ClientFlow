-- Read-only CF-016 rollout audit; no automatic deletion/reassignment of historical work.
SELECT 'project_tenant' AS violation, count(*) AS rows
FROM time_entries e LEFT JOIN projects p ON p.id = e.project_id AND p.organization_id = e.organization_id
WHERE p.id IS NULL
UNION ALL
SELECT 'task_project_tenant', count(*) FROM time_entries e
LEFT JOIN tasks t ON t.id = e.task_id AND t.organization_id = e.organization_id AND t.project_id = e.project_id
WHERE e.task_id IS NOT NULL AND t.id IS NULL
UNION ALL
SELECT 'nonpositive_duration', count(*) FROM time_entries WHERE minutes <= 0;

SELECT conname, convalidated FROM pg_constraint WHERE conrelid = 'time_entries'::regclass
AND conname IN ('time_entries_project_org_fk','time_entries_task_project_org_fk','time_entries_positive_minutes');
