/** Reviewed ownership inventory. New schema tables must be classified explicitly.
 * Classification does not grant privileges, authenticate a tenant or enable RLS.
 * V1 is frozen with migration 0058. Future policy/schema changes require a new
 * inventory version and migration; do not rewrite published migration history.
 */
export const directTenantTables = Object.freeze([
  "api_idempotency_keys",
  "api_keys",
  "analytics_daily_org_metrics",
  "analytics_monthly_org_metrics",
  "audit_logs",
  "billing_webhook_events",
  "client_notes",
  "clients",
  "domain_deliveries",
  "domain_event_heads",
  "domain_events",
  "feature_flag_overrides",
  "file_upload_intents",
  "invoices",
  "manual_invoice_counters",
  "manual_invoice_numbers",
  "notification_preferences",
  "notifications",
  "org_integrations",
  "organization_current_subscriptions",
  "organization_invitations",
  "organization_memberships",
  "organization_settings",
  "outbound_webhook_deliveries",
  "outbound_webhooks",
  "platform_admin_actions",
  "project_files",
  "project_members",
  "project_templates",
  "projects",
  "push_subscriptions",
  "subscriptions",
  "support_escalation_rules",
  "support_sla_config",
  "support_tickets",
  "task_attachment_upload_intents",
  "task_attachments",
  "task_audit_logs",
  "task_board_columns",
  "task_comments",
  "tasks",
  "time_entries",
  "usage_counters",
]);

// Nullable organization IDs do not make a row public. Null/global rows require
// a privileged repository, including pre-discovery billing events/admin records.
export const derivedTenantTables = Object.freeze({
  task_assignees: { parent: "tasks", foreignKey: "task_id" },
  support_ticket_messages: { parent: "support_tickets", foreignKey: "ticket_id" },
  support_ticket_events: { parent: "support_tickets", foreignKey: "ticket_id" },
  support_ticket_attachments: { parent: "support_ticket_messages", foreignKey: "message_id" },
});

// Global does not mean public. These tables require separately reviewed grants
// and bootstrap/admin/job repositories; no tenant-role privileges are implied.
export const globalTables = Object.freeze({
  account: "authentication credentials",
  session: "authentication credentials",
  two_factor: "authentication credentials",
  verification: "authentication credentials",
  billing_event_effects: "global billing coordination",
  billing_resource_claims: "global billing coordination",
  contact_submissions: "public intake/private processing",
  email_category_preferences: "identity-owned communication preferences",
  email_suppressions: "global delivery suppression",
  feature_flags: "global feature configuration",
  impersonation_sessions: "privileged admin sessions",
  permissions: "shared permission definitions",
  role_permissions: "shared role definitions",
  roles: "shared role definitions",
  plans: "shared plan catalog",
  plan_feature_limits: "shared plan catalog",
  platform_analytics_daily_metrics: "privileged global analytics",
  platform_analytics_monthly_metrics: "privileged global analytics",
  status_check_daily_rollups: "global service status",
  status_check_results: "global service status",
  status_components: "global service status/configuration",
  status_incident_components: "global service status",
  status_incident_updates: "global service status",
  status_incidents: "global service status",
  status_service_signals: "global service status",
  status_subscribers: "private global subscriber identities",
});
export const tenantTables = Object.freeze(
  [...directTenantTables, "organizations", ...Object.keys(derivedTenantTables)].sort(),
);
export const protectedTables = Object.freeze([...tenantTables, "user"].sort());
export const readCatalogTables = Object.freeze([
  "plans",
  "plan_feature_limits",
  "roles",
  "permissions",
  "role_permissions",
]);
export const identityReadColumns = Object.freeze([
  "id",
  "name",
  "email",
  "email_verified",
  "image",
  "is_suspended",
  "deleted_at",
  "deletion_scheduled_at",
]);
// A global identity may be a current/former member or a retained author/admin
// referenced by tenant history. Those references authorize row visibility only;
// column grants and application DTOs still restrict what may be disclosed.
export const identityReferences = Object.freeze({
  api_keys: ["created_by_user_id"],
  organization_invitations: ["invited_by_user_id"],
  organization_memberships: ["user_id", "invited_by_user_id"],
  organizations: ["suspended_by_admin_user_id"],
  outbound_webhooks: ["created_by_user_id"],
  client_notes: ["created_by_user_id"],
  clients: ["created_by_user_id"],
  project_files: ["uploaded_by_user_id"],
  project_members: ["user_id"],
  project_templates: ["created_by_user_id"],
  projects: ["created_by_user_id"],
  task_assignees: ["user_id"],
  task_attachments: ["uploaded_by_user_id"],
  task_audit_logs: ["actor_user_id"],
  task_comments: ["author_user_id"],
  tasks: ["assignee_user_id", "reporter_user_id"],
  time_entries: ["user_id"],
  audit_logs: ["actor_user_id"],
  notification_preferences: ["user_id"],
  notifications: ["user_id"],
  platform_admin_actions: ["platform_admin_user_id", "impersonated_as_user_id"],
  push_subscriptions: ["user_id"],
  support_ticket_attachments: ["uploaded_by_user_id"],
  support_ticket_events: ["actor_user_id"],
  support_ticket_messages: ["author_user_id"],
  support_tickets: ["created_by_user_id", "assigned_platform_admin_user_id"],
  org_integrations: ["installed_by_user_id"],
  domain_events: ["actor_user_id"],
});

export function validateOwnershipInventory(snapshot) {
  const tables = snapshot.tables;
  const classified = [...protectedTables, ...Object.keys(globalTables)];
  if (new Set(classified).size !== classified.length)
    throw new Error("Duplicate RLS ownership classification");
  const actual = Object.values(tables)
    .map((t) => t.name)
    .sort();
  if (JSON.stringify(actual) !== JSON.stringify([...classified].sort()))
    throw new Error("Unreviewed RLS table inventory drift");
  for (const name of directTenantTables) {
    if (!tables[`public.${name}`]?.columns.organization_id)
      throw new Error("Missing tenant column: " + name);
  }
  for (const [name, relationship] of Object.entries(derivedTenantTables)) {
    const table = tables[`public.${name}`];
    if (
      !Object.values(table.foreignKeys).some(
        (fk) =>
          fk.tableTo === relationship.parent && fk.columnsFrom.includes(relationship.foreignKey),
      )
    )
      throw new Error("Unreviewed RLS ownership relationship: " + name);
  }
  const actualReferences = tenantTables
    .flatMap((name) =>
      Object.values(tables[`public.${name}`].foreignKeys)
        .filter((fk) => fk.tableTo === "user")
        .flatMap((fk) => fk.columnsFrom.map((column) => `${name}.${column}`)),
    )
    .sort();
  const reviewedReferences = Object.entries(identityReferences)
    .flatMap(([name, columns]) => columns.map((column) => `${name}.${column}`))
    .sort();
  if (JSON.stringify(actualReferences) !== JSON.stringify(reviewedReferences))
    throw new Error("Unreviewed shared identity reference");
  return {
    tables: actual.length,
    tenantTables: tenantTables.length,
    sharedIdentityTables: 1,
    globalTables: Object.keys(globalTables).length,
  };
}

export function renderTenantPolicies() {
  const context = "nullif(pg_catalog.current_setting('app.current_org_id', true), '')";
  const predicate = (name) => {
    if (name === "organizations") return `"id" = ${context}`;
    if (directTenantTables.includes(name)) return `"organization_id" = ${context}`;
    const relation = derivedTenantTables[name];
    if (!relation) throw new Error("Unreviewed RLS policy target");
    if (name === "support_ticket_attachments")
      return `EXISTS (SELECT 1 FROM public.support_ticket_messages AS cf053_message JOIN public.support_tickets AS cf053_ticket ON cf053_ticket.id = cf053_message.ticket_id WHERE cf053_message.id = "support_ticket_attachments"."message_id" AND cf053_ticket.organization_id = ${context})`;
    return `EXISTS (SELECT 1 FROM public."${relation.parent}" AS cf053_parent WHERE cf053_parent.id = "${name}"."${relation.foreignKey}" AND cf053_parent.organization_id = ${context})`;
  };
  const tenantPolicies = tenantTables
    .flatMap((name) => [
      `CREATE POLICY clientflow_tenant_allow ON public."${name}" AS PERMISSIVE FOR ALL TO PUBLIC USING (${predicate(name)}) WITH CHECK (${predicate(name)});`,
      `CREATE POLICY clientflow_tenant_guard ON public."${name}" AS RESTRICTIVE FOR ALL TO PUBLIC USING (${predicate(name)}) WITH CHECK (${predicate(name)});`,
    ])
    .join("\n--> statement-breakpoint\n");
  const identities = Object.entries(identityReferences)
    .map(
      ([table, columns]) =>
        `EXISTS (SELECT 1 FROM public."${table}" WHERE (${columns.map((column) => `"${table}"."${column}" = "user"."id"`).join(" OR ")}) AND (${predicate(table)}))`,
    )
    .join(" OR ");
  return (
    tenantPolicies +
    "\n--> statement-breakpoint\n" +
    [
      `CREATE POLICY clientflow_tenant_allow ON public."user" AS PERMISSIVE FOR SELECT TO PUBLIC USING (${identities});`,
      `CREATE POLICY clientflow_tenant_guard ON public."user" AS RESTRICTIVE FOR SELECT TO PUBLIC USING (${identities});`,
    ].join("\n--> statement-breakpoint\n")
  );
}
