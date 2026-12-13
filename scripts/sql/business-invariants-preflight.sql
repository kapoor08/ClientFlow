-- Read-only CF-060 audit: counts only, no identifiers or automatic repairs.
SELECT * FROM (
SELECT 'cf060_clients_status' AS invariant, count(*) AS violations FROM "clients" WHERE ("status" IN ('active','inactive','archived')) IS FALSE
UNION ALL
SELECT 'cf060_projects_status' AS invariant, count(*) AS violations FROM "projects" WHERE ("status" IN ('planning','in_progress','on_hold','completed','cancelled')) IS FALSE
UNION ALL
SELECT 'cf060_projects_priority' AS invariant, count(*) AS violations FROM "projects" WHERE ("priority" IN ('low','medium','high','urgent')) IS FALSE
UNION ALL
SELECT 'cf060_projects_budget_type' AS invariant, count(*) AS violations FROM "projects" WHERE ("budget_type" IN ('fixed','hourly','milestone','retainer')) IS FALSE
UNION ALL
SELECT 'cf060_projects_budget_cents' AS invariant, count(*) AS violations FROM "projects" WHERE ("budget_cents" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_tasks_status' AS invariant, count(*) AS violations FROM "tasks" WHERE ("status" IN ('todo','in_progress','review','blocked','done')) IS FALSE
UNION ALL
SELECT 'cf060_tasks_priority' AS invariant, count(*) AS violations FROM "tasks" WHERE ("priority" IN ('low','medium','high','urgent')) IS FALSE
UNION ALL
SELECT 'cf060_tasks_estimate_minutes' AS invariant, count(*) AS violations FROM "tasks" WHERE ("estimate_minutes" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_tasks_actual_minutes' AS invariant, count(*) AS violations FROM "tasks" WHERE ("actual_minutes" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_task_board_columns_column_type' AS invariant, count(*) AS violations FROM "task_board_columns" WHERE ("column_type" IN ('todo','in_progress','testing_qa','completed')) IS FALSE
UNION ALL
SELECT 'cf060_project_files_size_bytes' AS invariant, count(*) AS violations FROM "project_files" WHERE ("size_bytes" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_task_attachments_size_bytes' AS invariant, count(*) AS violations FROM "task_attachments" WHERE ("size_bytes" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_organizations_status' AS invariant, count(*) AS violations FROM "organizations" WHERE ("status" IN ('active','suspended','deleted')) IS FALSE
UNION ALL
SELECT 'cf060_organization_settings_session_timeout_hours' AS invariant, count(*) AS violations FROM "organization_settings" WHERE ("session_timeout_hours" >= 1) IS FALSE
UNION ALL
SELECT 'cf060_organization_memberships_status' AS invariant, count(*) AS violations FROM "organization_memberships" WHERE ("status" IN ('active','suspended')) IS FALSE
UNION ALL
SELECT 'cf060_organization_invitations_status' AS invariant, count(*) AS violations FROM "organization_invitations" WHERE ("status" IN ('pending','accepted','revoked','expired')) IS FALSE
UNION ALL
SELECT 'cf060_subscriptions_status' AS invariant, count(*) AS violations FROM "subscriptions" WHERE ("status" IN ('incomplete','incomplete_expired','trialing','active','past_due','canceled','unpaid','paused')) IS FALSE
UNION ALL
SELECT 'cf060_subscriptions_billing_cycle' AS invariant, count(*) AS violations FROM "subscriptions" WHERE ("billing_cycle" IN ('monthly','yearly','month','year','day','week')) IS FALSE
UNION ALL
SELECT 'cf060_plans_monthly_price_cents' AS invariant, count(*) AS violations FROM "plans" WHERE ("monthly_price_cents" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_plans_yearly_price_cents' AS invariant, count(*) AS violations FROM "plans" WHERE ("yearly_price_cents" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_plans_trial_days' AS invariant, count(*) AS violations FROM "plans" WHERE ("trial_days" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_plans_monthly_api_calls_limit' AS invariant, count(*) AS violations FROM "plans" WHERE ("monthly_api_calls_limit" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_plans_display_order' AS invariant, count(*) AS violations FROM "plans" WHERE ("display_order" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_plans_max_seats' AS invariant, count(*) AS violations FROM "plans" WHERE ("max_seats" >= 1) IS FALSE
UNION ALL
SELECT 'cf060_plans_max_projects' AS invariant, count(*) AS violations FROM "plans" WHERE ("max_projects" >= 1) IS FALSE
UNION ALL
SELECT 'cf060_plans_max_clients' AS invariant, count(*) AS violations FROM "plans" WHERE ("max_clients" >= 1) IS FALSE
UNION ALL
SELECT 'cf060_plan_feature_limits_limit_value' AS invariant, count(*) AS violations FROM "plan_feature_limits" WHERE ("limit_value" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_invoices_status' AS invariant, count(*) AS violations FROM "invoices" WHERE ("status" IN ('draft','sent','overdue','paid','void','open','uncollectible','payment_failed','refunded','partially_refunded')) IS FALSE
UNION ALL
SELECT 'cf060_invoices_amount_due_cents' AS invariant, count(*) AS violations FROM "invoices" WHERE ("amount_due_cents" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_invoices_amount_paid_cents' AS invariant, count(*) AS violations FROM "invoices" WHERE ("amount_paid_cents" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_invoices_amount_refunded_cents' AS invariant, count(*) AS violations FROM "invoices" WHERE ("amount_refunded_cents" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_invoices_subtotal_cents' AS invariant, count(*) AS violations FROM "invoices" WHERE ("subtotal_cents" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_invoices_dunning_stage' AS invariant, count(*) AS violations FROM "invoices" WHERE ("dunning_stage" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_support_tickets_status' AS invariant, count(*) AS violations FROM "support_tickets" WHERE ("status" IN ('open','in_progress','waiting_on_user','resolved','closed')) IS FALSE
UNION ALL
SELECT 'cf060_support_tickets_priority' AS invariant, count(*) AS violations FROM "support_tickets" WHERE ("priority" IN ('low','normal','high','urgent')) IS FALSE
UNION ALL
SELECT 'cf060_support_tickets_category' AS invariant, count(*) AS violations FROM "support_tickets" WHERE ("category" IN ('billing','technical','general','feature_request','bug_report')) IS FALSE
UNION ALL
SELECT 'cf060_support_tickets_escalation_level' AS invariant, count(*) AS violations FROM "support_tickets" WHERE ("escalation_level" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_support_ticket_messages_author_role' AS invariant, count(*) AS violations FROM "support_ticket_messages" WHERE ("author_role" IN ('admin','user')) IS FALSE
UNION ALL
SELECT 'cf060_support_sla_config_priority' AS invariant, count(*) AS violations FROM "support_sla_config" WHERE ("priority" IN ('low','normal','high','urgent')) IS FALSE
UNION ALL
SELECT 'cf060_support_sla_config_first_response_minutes' AS invariant, count(*) AS violations FROM "support_sla_config" WHERE ("first_response_minutes" >= 1) IS FALSE
UNION ALL
SELECT 'cf060_support_sla_config_resolution_minutes' AS invariant, count(*) AS violations FROM "support_sla_config" WHERE ("resolution_minutes" >= 1) IS FALSE
UNION ALL
SELECT 'cf060_outbound_webhook_deliveries_status' AS invariant, count(*) AS violations FROM "outbound_webhook_deliveries" WHERE ("status" IN ('delivered','permanent_fail','exhausted')) IS FALSE
UNION ALL
SELECT 'cf060_outbound_webhook_deliveries_attempts' AS invariant, count(*) AS violations FROM "outbound_webhook_deliveries" WHERE ("attempts" >= 1) IS FALSE
UNION ALL
SELECT 'cf060_status_components_current_state' AS invariant, count(*) AS violations FROM "status_components" WHERE ("current_state" IN ('operational','degraded','outage','maintenance','unknown')) IS FALSE
UNION ALL
SELECT 'cf060_status_components_auto_open_incident_after_min' AS invariant, count(*) AS violations FROM "status_components" WHERE ("auto_open_incident_after_min" >= 1) IS FALSE
UNION ALL
SELECT 'cf060_status_incidents_current_state' AS invariant, count(*) AS violations FROM "status_incidents" WHERE ("current_state" IN ('investigating','identified','monitoring','resolved')) IS FALSE
UNION ALL
SELECT 'cf060_status_incidents_impact' AS invariant, count(*) AS violations FROM "status_incidents" WHERE ("impact" IN ('none','minor','major','critical')) IS FALSE
UNION ALL
SELECT 'cf060_status_incident_updates_state_at_post' AS invariant, count(*) AS violations FROM "status_incident_updates" WHERE ("state_at_post" IN ('investigating','identified','monitoring','resolved')) IS FALSE
UNION ALL
SELECT 'cf060_status_check_daily_rollups_worst_state_on_day' AS invariant, count(*) AS violations FROM "status_check_daily_rollups" WHERE ("worst_state_on_day" IN ('operational','degraded','outage','maintenance','unknown')) IS FALSE
UNION ALL
SELECT 'cf060_status_check_daily_rollups_total_checks' AS invariant, count(*) AS violations FROM "status_check_daily_rollups" WHERE ("total_checks" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_status_check_daily_rollups_successful_checks' AS invariant, count(*) AS violations FROM "status_check_daily_rollups" WHERE ("successful_checks" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_status_check_daily_rollups_avg_latency_ms' AS invariant, count(*) AS violations FROM "status_check_daily_rollups" WHERE ("avg_latency_ms" >= 0) IS FALSE
UNION ALL
SELECT 'cf060_rollup_success_total' AS invariant, count(*) AS violations FROM "status_check_daily_rollups" WHERE ("successful_checks" <= "total_checks") IS FALSE
UNION ALL
SELECT 'cf060_rollup_uptime_range' AS invariant, count(*) AS violations FROM "status_check_daily_rollups" WHERE ("uptime_bp" BETWEEN 0 AND 10000) IS FALSE
UNION ALL
SELECT 'webhook_deliveries_webhook_org_fk' AS invariant, count(*) AS violations FROM "outbound_webhook_deliveries" child LEFT JOIN "outbound_webhooks" parent ON parent.id=child.webhook_id AND parent.organization_id=child.organization_id WHERE parent.id IS NULL
) findings WHERE violations > 0 ORDER BY invariant;
