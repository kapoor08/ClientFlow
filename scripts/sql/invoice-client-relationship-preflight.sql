-- Read-only CF-018 rollout audit. Preserve invoices; review/repair links deliberately.
SELECT 'missing_or_foreign_client' AS violation, count(*) AS rows
FROM invoices i
LEFT JOIN clients c ON c.id = i.client_id AND c.organization_id = i.organization_id
WHERE i.client_id IS NOT NULL AND c.id IS NULL;

-- Informational: null-client subscription invoices and soft-deleted clients are FK-compatible.
SELECT 'manual_without_client' AS category, count(*) AS rows FROM invoices WHERE is_manual = true AND client_id IS NULL
UNION ALL
SELECT 'subscription_without_client', count(*) FROM invoices WHERE is_manual = false AND client_id IS NULL
UNION ALL
SELECT 'soft_deleted_client', count(*) FROM invoices i
JOIN clients c ON c.id = i.client_id AND c.organization_id = i.organization_id
WHERE c.deleted_at IS NOT NULL;

SELECT conname, convalidated, condeferrable, condeferred FROM pg_constraint
WHERE conrelid = 'invoices'::regclass AND conname = 'invoices_client_org_fk';
