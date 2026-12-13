/** Closed application domains only. Provider payloads, arbitrary event names,
 * historical actor membership and compensating cleanup scope are not enums.
 * Expressions are repository-owned SQL, never request input.
 */
type Invariant = { table: string; name: string; expression: string };
const domain = (table: string, column: string, values: string[]): Invariant => ({
  table,
  name: `cf060_${table}_${column}`,
  expression: `"${column}" IN (${values.map((value) => `'${value}'`).join(",")})`,
});
const minimum = (table: string, column: string, min = 0): Invariant => ({
  table,
  name: `cf060_${table}_${column}`,
  expression: `"${column}" >= ${min}`,
});
const priority = ["low", "medium", "high", "urgent"];
const supportPriority = ["low", "normal", "high", "urgent"];
const componentState = ["operational", "degraded", "outage", "maintenance", "unknown"];
const incidentState = ["investigating", "identified", "monitoring", "resolved"];
export const BUSINESS_INVARIANTS: Invariant[] = [
  domain("clients", "status", ["active", "inactive", "archived"]),
  domain("projects", "status", ["planning", "in_progress", "on_hold", "completed", "cancelled"]),
  domain("projects", "priority", priority),
  domain("projects", "budget_type", ["fixed", "hourly", "milestone", "retainer"]),
  minimum("projects", "budget_cents"),
  domain("tasks", "status", ["todo", "in_progress", "review", "blocked", "done"]),
  domain("tasks", "priority", priority),
  minimum("tasks", "estimate_minutes"),
  minimum("tasks", "actual_minutes"),
  domain("task_board_columns", "column_type", ["todo", "in_progress", "testing_qa", "completed"]),
  minimum("project_files", "size_bytes"),
  minimum("task_attachments", "size_bytes"),
  domain("organizations", "status", ["active", "suspended", "deleted"]),
  minimum("organization_settings", "session_timeout_hours", 1),
  domain("organization_memberships", "status", ["active", "suspended"]),
  domain("organization_invitations", "status", ["pending", "accepted", "revoked", "expired"]),
  domain("subscriptions", "status", [
    "incomplete",
    "incomplete_expired",
    "trialing",
    "active",
    "past_due",
    "canceled",
    "unpaid",
    "paused",
  ]),
  domain("subscriptions", "billing_cycle", ["monthly", "yearly", "month", "year", "day", "week"]),
  ...[
    "monthly_price_cents",
    "yearly_price_cents",
    "trial_days",
    "monthly_api_calls_limit",
    "display_order",
  ].map((column) => minimum("plans", column)),
  ...["max_seats", "max_projects", "max_clients"].map((column) => minimum("plans", column, 1)),
  minimum("plan_feature_limits", "limit_value"),
  // Refund/payment-failure states are produced internally in addition to Stripe's invoice states.
  domain("invoices", "status", [
    "draft",
    "sent",
    "overdue",
    "paid",
    "void",
    "open",
    "uncollectible",
    "payment_failed",
    "refunded",
    "partially_refunded",
  ]),
  ...[
    "amount_due_cents",
    "amount_paid_cents",
    "amount_refunded_cents",
    "subtotal_cents",
    "dunning_stage",
  ].map((column) => minimum("invoices", column)),
  domain("support_tickets", "status", [
    "open",
    "in_progress",
    "waiting_on_user",
    "resolved",
    "closed",
  ]),
  domain("support_tickets", "priority", supportPriority),
  domain("support_tickets", "category", [
    "billing",
    "technical",
    "general",
    "feature_request",
    "bug_report",
  ]),
  minimum("support_tickets", "escalation_level"),
  domain("support_ticket_messages", "author_role", ["admin", "user"]),
  domain("support_sla_config", "priority", supportPriority),
  minimum("support_sla_config", "first_response_minutes", 1),
  minimum("support_sla_config", "resolution_minutes", 1),
  domain("outbound_webhook_deliveries", "status", ["delivered", "permanent_fail", "exhausted"]),
  minimum("outbound_webhook_deliveries", "attempts", 1),
  domain("status_components", "current_state", componentState),
  minimum("status_components", "auto_open_incident_after_min", 1),
  domain("status_incidents", "current_state", incidentState),
  domain("status_incidents", "impact", ["none", "minor", "major", "critical"]),
  domain("status_incident_updates", "state_at_post", incidentState),
  domain("status_check_daily_rollups", "worst_state_on_day", componentState),
  minimum("status_check_daily_rollups", "total_checks"),
  minimum("status_check_daily_rollups", "successful_checks"),
  minimum("status_check_daily_rollups", "avg_latency_ms"),
  {
    table: "status_check_daily_rollups",
    name: "cf060_rollup_success_total",
    expression: '"successful_checks" <= "total_checks"',
  },
  {
    table: "status_check_daily_rollups",
    name: "cf060_rollup_uptime_range",
    expression: '"uptime_bp" BETWEEN 0 AND 10000',
  },
];
