import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { getTableConfig, type AnyPgTable } from "drizzle-orm/pg-core";
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { domainEvents, domainDeliveries, domainEventHeads } from "@/db/schemas/domain-events";
import { orgIntegrations } from "@/db/schemas/integrations";
import { supportTickets, supportTicketMessages, supportTicketEvents } from "@/db/schemas/support";
import { readFileSync } from "node:fs";
import {
  apiIdempotencyKeys,
  billingWebhookEvents,
  billingEventEffects,
  billingResourceClaims,
  plans,
  planFeatureLimits,
  subscriptions,
  organizationCurrentSubscriptions,
  invoices,
  usageCounters,
  manualInvoiceCounters,
  manualInvoiceNumbers,
} from "@/db/schemas/billing";
import {
  clients,
  clientNotes,
  projects,
  projectMembers,
  tasks,
  taskBoardColumns,
  projectFiles,
  taskComments,
  fileUploadIntents,
  taskAssignees,
  taskAuditLogs,
  taskAttachments,
  taskAttachmentUploadIntents,
  timeEntries,
} from "@/db/schemas/work";
import { user, session, account, twoFactorTable, verification } from "@/db/auth-schema";
import {
  statusComponents,
  statusIncidents,
  statusIncidentComponents,
  statusIncidentUpdates,
} from "@/db/schemas/status";
import {
  organizations,
  organizationSettings,
  organizationMemberships,
  organizationInvitations,
  apiKeys,
  outboundWebhooks,
  outboundWebhookDeliveries,
  roles,
} from "@/db/schemas/access";
import {
  auditLogs,
  notifications,
  notificationPreferences,
  pushSubscriptions,
  emailSuppressions,
  emailCategoryPreferences,
  platformAdminActions,
} from "@/db/schemas/platform";

if (process.env.CLIENTFLOW_TRANSACTION_TESTS !== "1")
  throw new Error(
    "Set CLIENTFLOW_TRANSACTION_TESTS=1 to allow isolated database transaction tests.",
  );
const url =
  process.env.CLIENTFLOW_TRANSACTION_TEST_DATABASE_URL ||
  process.env.NEON_DATABASE_URL ||
  process.env.DATABASE_URL;
if (!url) throw new Error("A Neon HTTP database URL is required.");
const client = neon<boolean, boolean>(url);
export const schema = `cf024_tx_${randomUUID().replaceAll("-", "")}`;
function assertSchema() {
  if (!/^cf024_tx_[a-f0-9]{32}$/.test(schema)) throw new Error("Unsafe test schema");
}
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
export const table = (name: string) => `${quote(schema)}.${quote(name)}`;
const databaseTimezone = new AsyncLocalStorage<string>();
const configuredTimezone = process.env.CLIENTFLOW_TRANSACTION_TEST_TIMEZONE;
if (
  configuredTimezone &&
  !["UTC", "Asia/Kolkata", "Asia/Calcutta", "America/Los_Angeles", "Pacific/Kiritimati"].includes(
    configuredTimezone,
  )
)
  throw new Error("Unsupported transaction fixture timezone");
const currentTimezone = () => databaseTimezone.getStore() ?? configuredTimezone;
export const withDatabaseTimezone = <T>(timezone: string, operation: () => Promise<T>) =>
  databaseTimezone.run(timezone, operation);
export const raw = (query: string, params: unknown[] = []) => {
  const timezone = currentTimezone();
  return timezone
    ? client
        .transaction<
          false,
          false
        >([client.query("select set_config('TimeZone', $1, true)", [timezone]), client.query(query, params)], { arrayMode: false, fullResults: false })
        .then((results) => results[1])
    : client.query<false, false>(query, params);
};
/** Owned-schema query under a transaction-local timezone; pooled sessions are
 * never left with a changed timezone after a boundary test.
 */
export async function rawInTimezone(query: string, params: unknown[], timezone: string) {
  const results = await client.transaction([
    prefix(),
    client.query("select set_config('TimeZone', $1, true)", [timezone]),
    client.query(query, params),
  ]);
  return results[2];
}
type NativeQuery = ReturnType<typeof client.query>;
type QueryOptions = Parameters<typeof client.query>[2];
type ScopedQuery = { native: NativeQuery; then: PromiseLike<unknown>["then"] };
const prefix = () =>
  client.query<boolean, boolean>("select set_config('search_path', $1, true)", [schema], {
    fullResults: true,
  });
const sessionPrefix = () => {
  const timezone = currentTimezone();
  return [
    prefix(),
    ...(timezone
      ? [
          client.query<boolean, boolean>("select set_config('TimeZone', $1, true)", [timezone], {
            fullResults: true,
          }),
        ]
      : []),
  ];
};
// The application still uses the actual Neon HTTP Drizzle adapter and SQL transaction.
// Every business statement runs in this owned schema, with an optional test-only
// transaction-local timezone override.
const scopedClient = {
  query(query: string, params: unknown[], options: QueryOptions): ScopedQuery {
    const native = client.query(query, params, options);
    return {
      native,
      then(resolve, reject) {
        return client
          .transaction([...sessionPrefix(), native], { fullResults: true })
          .then((results) => results.at(-1))
          .then(resolve, reject);
      },
    };
  },
  transaction(queries: ScopedQuery[], options: Parameters<typeof client.transaction>[1]) {
    return client
      .transaction([...sessionPrefix(), ...queries.map((query) => query.native)], options)
      .then((results) => results.slice(-queries.length));
  },
};
type RecordedQuery = { sql: string; params: unknown[] };
let queryCapture: RecordedQuery[] | undefined;
/** Test-only observer: count actual service SQL, including batched work. */
export async function captureQueries<T>(operation: () => Promise<T>) {
  if (queryCapture) throw new Error("Query capture cannot be nested.");
  const queries: RecordedQuery[] = [];
  queryCapture = queries;
  try {
    return { value: await operation(), queries };
  } finally {
    queryCapture = undefined;
  }
}
/** EXPLAIN must share the fixture search_path, including raw correlated subqueries. */
export async function explainScopedQuery(statement: string, params: unknown[]) {
  if (!/^select\s/i.test(statement.trim()))
    throw new Error("Only fixture SELECT plans are supported.");
  const results = await client.transaction(
    [
      prefix(),
      client.query(`explain (analyze,buffers,format json) ${statement}`, params, {
        fullResults: true,
      }),
    ],
    { fullResults: true },
  );
  return results[1].rows as Record<string, unknown>[];
}
export async function applyWorkQueryIndexMigration() {
  const statements = readFileSync("drizzle/0052_work_query_indexes.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((statement) => {
      if (/\bpublic\.|"public"\./.test(statement))
        throw new Error("Unsafe work-index fixture scope.");
      return client.query(
        statement.replace(/ON "(\w+)"/g, (_match, name: string) => `ON ${table(name)}`),
      );
    });
  await client.transaction([prefix(), ...statements]);
}
export const db = drizzle({
  client: scopedClient as unknown as typeof client,
  logger: {
    logQuery(query: string, params: unknown[]) {
      queryCapture?.push({ sql: query, params: [...params] });
    },
  },
});
const tables: AnyPgTable[] = [
  supportTicketEvents,
  supportTicketMessages,
  supportTickets,
  domainDeliveries,
  domainEvents,
  domainEventHeads,
  orgIntegrations,
  outboundWebhookDeliveries,
  taskAttachments,
  taskAttachmentUploadIntents,
  timeEntries,
  taskAssignees,
  taskAuditLogs,
  manualInvoiceCounters,
  manualInvoiceNumbers,
  organizationInvitations,
  clientNotes,
  projectMembers,
  projectFiles,
  taskComments,
  fileUploadIntents,
  usageCounters,
  billingResourceClaims,
  billingWebhookEvents,
  billingEventEffects,
  planFeatureLimits,
  plans,
  subscriptions,
  organizationCurrentSubscriptions,
  invoices,
  roles,
  platformAdminActions,
  apiIdempotencyKeys,
  clients,
  projects,
  tasks,
  taskBoardColumns,
  user,
  session,
  account,
  twoFactorTable,
  verification,
  organizations,
  organizationSettings,
  organizationMemberships,
  apiKeys,
  outboundWebhooks,
  auditLogs,
  notifications,
  notificationPreferences,
  pushSubscriptions,
  emailSuppressions,
  emailCategoryPreferences,
  statusComponents,
  statusIncidents,
  statusIncidentComponents,
  statusIncidentUpdates,
];
let created = false;
let invoiceLegacyFixture = false;
let assignmentLegacyFixture = false;
export const enableAssignmentLegacyFixture = () => {
  assignmentLegacyFixture = true;
};
export let assignmentBackfill: Record<string, unknown>[] = [];
export const enableInvoiceLegacyFixture = () => {
  invoiceLegacyFixture = true;
};
export let invoiceNumberingBackfill: Record<string, unknown>[] = [];
export let billingMigrationBackfill: {
  id: string;
  processing_state: string;
  processing_error: string | null;
}[] = [];
export async function setup() {
  assertSchema();
  await raw(`create schema ${quote(schema)}`);
  created = true;
  const tableStatements: string[] = [];
  for (const source of tables) {
    if (
      source === billingEventEffects ||
      source === domainEvents ||
      source === domainDeliveries ||
      source === domainEventHeads ||
      source === billingResourceClaims ||
      source === manualInvoiceCounters ||
      source === manualInvoiceNumbers ||
      source === fileUploadIntents
    )
      continue;
    const config = getTableConfig(source);
    tableStatements.push(
      `create table ${table(config.name)} (like public.${quote(config.name)} including defaults including constraints)`,
    );
    const primary =
      config.primaryKeys[0]?.columns ?? config.columns.filter((column) => column.primary);
    if (primary.length)
      tableStatements.push(
        `alter table ${table(config.name)} add primary key (${primary.map((column) => quote(column.name)).join(",")})`,
      );
  }
  // Execute the same DDL atomically on PostgreSQL, avoiding one HTTP request and
  // durable commit per table/index. No constraints or schema definitions change.
  await raw(
    `DO $cf099_fixture_tables$ BEGIN\n${tableStatements.join(";\n")};\nEND $cf099_fixture_tables$`,
  );
  // Resource binding is upgraded by migration 0048 below, including when the
  // source database already has that nullable column/check.
  await raw(`alter table ${table("project_files")} drop column if exists resource_type`);
  // Always test the real upgrade from the legacy receipt shape, even once
  // migration 0035 has been applied to the source database's public schema.
  for (const column of ["processing_state", "claim_token", "lease_expires_at", "attempts"])
    await raw(
      `alter table ${table("billing_webhook_events")} drop column if exists ${quote(column)}`,
    );
  await raw(
    `insert into ${table("billing_webhook_events")} (id,provider,event_id,event_type,processed_at) values ('legacy-done','stripe','evt_legacy_done','fixture',now()), ('legacy-review','stripe','evt_legacy_review','fixture',null)`,
  );
  const migration = readFileSync("drizzle/0035_billing_event_execution.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(Boolean)
    .map((statement) => {
      const scoped = statement.replaceAll(
        '"public"."billing_webhook_events"',
        table("billing_webhook_events"),
      );
      if (/"public"\.|\bpublic\./.test(scoped))
        throw new Error("Migration fixture cannot address public schema.");
      return client.query<boolean, boolean>(scoped);
    });
  await client.transaction([prefix(), ...migration]);
  billingMigrationBackfill = (await client.query<false, false>(
    `select id,processing_state,processing_error from ${table("billing_webhook_events")} order by id`,
  )) as typeof billingMigrationBackfill;
  // Invoice indexes are deliberately not copied by LIKE. Exercise the actual
  // identity migration against a legacy nonunique index in this schema.
  await raw(
    `create index invoices_external_invoice_idx on ${table("invoices")} (external_invoice_id)`,
  );
  await applyProviderInvoiceMigration();
  const resourceMigration = readFileSync("drizzle/0037_billing_resource_ordering.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((statement) => {
      if (/"public"\.|\bpublic\./.test(statement))
        throw new Error("Unsafe resource migration scope.");
      return client.query<boolean, boolean>(statement);
    });
  await client.transaction([prefix(), ...resourceMigration]);
  // LIKE copies checks but not indexes. Always exercise the upgrade from the
  // old usage shape, even after the public migration has been applied.
  for (const constraint of [
    "usage_counters_month_start_check",
    "usage_counters_month_end_check",
    "usage_counters_nonnegative_check",
  ])
    await raw(
      `alter table ${table("usage_counters")} drop constraint if exists ${quote(constraint)}`,
    );
  await applyUsageMigration();
  // Test quota installation on both pre-migration and already-upgraded sources.
  await raw(`alter table ${table("project_files")} drop column if exists upload_intent_id`);
  const quotaMigration = readFileSync("drizzle/0039_atomic_quota_admission.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((statement) => {
      const scoped = statement
        .replaceAll('"public".', `${quote(schema)}.`)
        .replaceAll("public.", `${quote(schema)}.`);
      if (/"public"\.|\bpublic\./.test(scoped)) throw new Error("Unsafe quota migration scope.");
      return client.query<boolean, boolean>(scoped);
    });
  await client.transaction([prefix(), ...quotaMigration]);
  if (invoiceLegacyFixture) {
    await raw(
      `insert into ${table("organizations")} (id,name,slug) values ('legacy-invoices','Legacy','legacy-invoices')`,
    );
    await raw(`insert into ${table("invoices")} (id,organization_id,is_manual,number,status,amount_due_cents,amount_paid_cents,sent_at) values
      ('legacy-42','legacy-invoices',true,'INV-0042','draft',0,0,null),
      ('legacy-99','legacy-invoices',true,' INV-0099 ','sent',0,0,now()),
      ('legacy-custom','legacy-invoices',true,'CUSTOM-7','draft',0,0,null),
      ('legacy-provider','legacy-invoices',false,'INV-4000','paid',0,0,null)`);
  }
  const numberingMigration = readFileSync("drizzle/0040_manual_invoice_numbering.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((statement) => {
      const scoped = statement
        .replaceAll('"public".', `${quote(schema)}.`)
        .replaceAll("public.", `${quote(schema)}.`);
      if (/"public"\.|\bpublic\./.test(scoped)) throw new Error("Unsafe invoice migration scope.");
      return client.query<boolean, boolean>(scoped);
    });
  await client.transaction([prefix(), ...numberingMigration]);
  if (invoiceLegacyFixture) {
    invoiceNumberingBackfill = await client.query<
      false,
      false
    >(`select i.id,i.number,n.issued_at,c.last_value::text from ${table("invoices")} i
      left join ${table("manual_invoice_numbers")} n on n.invoice_id=i.id
      left join ${table("manual_invoice_counters")} c on c.organization_id=i.organization_id order by i.id`);
  }
  const lifecycle = readFileSync("drizzle/0041_manual_invoice_lifecycle.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((statement) => client.query<boolean, boolean>(scopeInvoiceLifecycle(statement)));
  await client.transaction([prefix(), ...lifecycle]);
  const taxMigration = readFileSync("drizzle/0042_manual_invoice_tax_snapshot.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((statement) => client.query<boolean, boolean>(scopeInvoiceLifecycle(statement)));
  await client.transaction([prefix(), ...taxMigration]);
  const assigneesMigration = readFileSync("drizzle/0043_atomic_task_assignees.sql", "utf8");
  await client.transaction([prefix(), client.query(scopeInvoiceLifecycle(assigneesMigration))]);
  await raw(
    `create unique index task_assignees_task_user_unique on ${table("task_assignees")} (task_id,user_id)`,
  );
  await raw(
    `create unique index organization_memberships_org_user_unique on ${table("organization_memberships")} (organization_id,user_id)`,
  );
  if (assignmentLegacyFixture) {
    await raw(
      `insert into ${table("organizations")} (id,name,slug) values ('legacy-assignments','Legacy','legacy-assignments')`,
    );
    await raw(
      `insert into ${table("user")} (id,name,email) values ('legacy-a','A','legacy-a@fixture.invalid'),('legacy-b','B','legacy-b@fixture.invalid')`,
    );
    await raw(
      `insert into ${table("roles")} (id,scope,key,name) values ('legacy-role','organization','member','Member')`,
    );
    await raw(`insert into ${table("organization_memberships")} (id,organization_id,user_id,role_id,status) values
      ('legacy-ma','legacy-assignments','legacy-a','legacy-role','suspended'),('legacy-mb','legacy-assignments','legacy-b','legacy-role','suspended')`);
    await raw(
      `insert into ${table("clients")} (id,organization_id,name,status) values ('legacy-client','legacy-assignments','Client','active')`,
    );
    await raw(
      `insert into ${table("projects")} (id,organization_id,client_id,name,status) values ('legacy-project','legacy-assignments','legacy-client','Project','in_progress')`,
    );
    await raw(`insert into ${table("tasks")} (id,organization_id,project_id,title,status,assignee_user_id) values
      ('legacy-primary','legacy-assignments','legacy-project','Primary','todo','legacy-a'),
      ('legacy-join','legacy-assignments','legacy-project','Join','todo',null),
      ('legacy-union','legacy-assignments','legacy-project','Union','todo','legacy-a')`);
    await raw(
      `insert into ${table("task_assignees")} (id,task_id,user_id) values ('legacy-ja','legacy-join','legacy-b'),('legacy-jb','legacy-union','legacy-b')`,
    );
  }
  const assignmentInvariant = readFileSync("drizzle/0044_task_assignment_invariant.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(Boolean)
    .map((statement) => client.query(scopeInvoiceLifecycle(statement)));
  await client.transaction([prefix(), ...assignmentInvariant]);
  const ordering = readFileSync("drizzle/0045_atomic_task_reordering.sql", "utf8");
  await client.transaction([prefix(), client.query(scopeInvoiceLifecycle(ordering))]);
  if (assignmentLegacyFixture)
    assignmentBackfill = await client.query<
      false,
      false
    >(`select t.id,t.assignee_user_id primary_id,
    array(select a.user_id from ${table("task_assignees")} a where a.task_id=t.id order by a.user_id) ids
    from ${table("tasks")} t where t.organization_id='legacy-assignments' order by t.id`);
  await raw(
    `create unique index status_incidents_slug_unique on ${table("status_incidents")} (slug)`,
  );
  await raw(
    `create unique index api_idempotency_keys_org_key_unique on ${table("api_idempotency_keys")} (organization_id, key)`,
  );
  await raw(
    `create unique index billing_webhook_events_provider_event_unique on ${table("billing_webhook_events")} (provider,event_id)`,
  );
  await raw(
    `create unique index organization_current_subscriptions_organization_unique on ${table("organization_current_subscriptions")} (organization_id)`,
  );
  const references = [
    ["task_assignees", "task_id", "tasks"],
    ["task_attachments", "task_id", "tasks"],
    ["task_assignees", "user_id", "user"],
    ["task_audit_logs", "task_id", "tasks"],
    ["task_audit_logs", "actor_user_id", "user"],
    ["subscriptions", "plan_id", "plans"],
    ["subscriptions", "organization_id", "organizations"],
    ["organization_current_subscriptions", "subscription_id", "subscriptions"],
    ["invoices", "subscription_id", "subscriptions"],
    ["usage_counters", "organization_id", "organizations"],
    ["project_files", "project_id", "projects"],
    ["task_comments", "task_id", "tasks"],
    ["task_comments", "author_user_id", "user"],
    ["api_idempotency_keys", "organization_id", "organizations"],
    ["projects", "client_id", "clients"],
    ["tasks", "project_id", "projects"],
    ["session", "user_id", "user"],
    ["account", "user_id", "user"],
    ["two_factor", "user_id", "user"],
    ["status_incident_updates", "incident_id", "status_incidents"],
    ["status_incident_components", "incident_id", "status_incidents"],
    ["status_incident_components", "component_id", "status_components"],
  ];
  for (const [name, column, target] of references)
    await raw(
      `alter table ${table(name)} add foreign key (${quote(column)}) references ${table(target)} (id) on delete cascade`,
    );
  await raw(
    `create function ${table("reject_change")}() returns trigger language plpgsql as $$ begin raise exception 'intentional CF024 rollback test'; end $$`,
  );
  const outbox = readFileSync("drizzle/0046_domain_outbox.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => client.query(scopeInvoiceLifecycle(s)));
  await client.transaction([prefix(), ...outbox]);
  const fileDelivery = readFileSync("drizzle/0047_file_notification_commit.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => client.query(scopeInvoiceLifecycle(s)));
  await client.transaction([prefix(), ...fileDelivery]);
  const verifiedAssets = readFileSync("drizzle/0048_verified_project_assets.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => client.query(scopeInvoiceLifecycle(s)));
  await client.transaction([prefix(), ...verifiedAssets]);
  const boundedContent = readFileSync("drizzle/0049_bounded_upload_content.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => client.query(scopeInvoiceLifecycle(s)));
  await client.transaction([prefix(), ...boundedContent]);
  const durableDeletion = readFileSync("drizzle/0050_durable_file_deletion.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => client.query(scopeInvoiceLifecycle(s)));
  await client.transaction([prefix(), ...durableDeletion]);
}
/** Legacy relationship fixtures intentionally predate receipt-bound attachments.
 * Current-schema enforcement is always present in the separate migrated DB suite.
 */
export async function applyTaskAttachmentOwnershipMigration() {
  // ORM cloning supplies the table/columns; install the real CF-104 trigger bodies.
  const taskOwnership = readFileSync("drizzle/0056_task_attachment_receipts.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter((s) => /^CREATE (FUNCTION|TRIGGER) /i.test(s))
    .map((s) => client.query(scopeInvoiceLifecycle(s)));
  await client.transaction([prefix(), ...taskOwnership]);
}
/** Opt-in: legacy fixtures in other suites intentionally omit these relationships. */
export async function applyTenantRelationshipMigration() {
  for (const name of ["clients", "projects"])
    await raw(
      `create unique index if not exists ${quote(`${name}_id_org_unique`)} on ${table(name)} (id,organization_id)`,
    );
  const statements = readFileSync("drizzle/0051_tenant_relationship_boundaries.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => client.query(scopeInvoiceLifecycle(s)));
  await client.transaction([prefix(), ...statements]);
}
export async function tenantRelationshipPreflight() {
  const guard = readFileSync("drizzle/0051_tenant_relationship_boundaries.sql", "utf8").split(
    "--> statement-breakpoint",
  )[3];
  await client.transaction([prefix(), client.query(scopeInvoiceLifecycle(guard))]);
}
export async function attemptUnreviewedRlsEnable() {
  const template = readFileSync("scripts/rls/02-enable-tables.sql", "utf8");
  const guard = template.match(/DO \$\$[\s\S]+?END \$\$;/)?.[0];
  if (!guard) throw new Error("Missing RLS rollout guard.");
  const enables = template
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("ALTER TABLE "));
  await client.transaction([
    prefix(),
    client.query("select set_config('app.rls_rollout_approved','',true)"),
    client.query(guard),
    ...enables.map((statement) => client.query(statement)),
  ]);
}
export async function reconcileDeletedFileReceipts() {
  const statement = readFileSync("drizzle/0050_durable_file_deletion.sql", "utf8")
    .split("--> statement-breakpoint")
    .at(-1)!;
  await raw(scopeInvoiceLifecycle(statement));
}
export async function applyProviderInvoiceMigration() {
  const invoiceMigration = readFileSync("drizzle/0036_provider_invoice_identity.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(Boolean)
    .map((statement) => {
      if (/"public"\.|\bpublic\./.test(statement))
        throw new Error("Migration fixture cannot address public schema.");
      return client.query<boolean, boolean>(statement);
    });
  await client.transaction([prefix(), ...invoiceMigration]);
}
export async function applyUsageMigration() {
  const statements = readFileSync("drizzle/0038_monthly_usage_integrity.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((statement) => {
      if (/"public"\.|\bpublic\./.test(statement)) throw new Error("Unsafe usage migration scope.");
      return client.query<boolean, boolean>(statement);
    });
  await client.transaction([prefix(), ...statements]);
}
function scopeInvoiceLifecycle(statement: string): string {
  const scoped = statement
    .replaceAll('"public".', `${quote(schema)}.`)
    .replaceAll("public.", `${quote(schema)}.`);
  if (/"public"\.|\bpublic\./.test(scoped))
    throw new Error("Unsafe invoice lifecycle migration scope.");
  return scoped;
}
export async function invoiceLifecyclePreflight() {
  const guard = readFileSync("drizzle/0041_manual_invoice_lifecycle.sql", "utf8").split(
    "--> statement-breakpoint",
  )[2];
  await client.transaction([prefix(), client.query(scopeInvoiceLifecycle(guard))]);
}
export async function invoiceTaxPreflight() {
  const guard = readFileSync("drizzle/0042_manual_invoice_tax_snapshot.sql", "utf8").split(
    "--> statement-breakpoint",
  )[2];
  await client.transaction([prefix(), client.query(scopeInvoiceLifecycle(guard))]);
}
export async function assignmentInvariantPreflight() {
  const preflight = readFileSync("drizzle/0044_task_assignment_invariant.sql", "utf8").split(
    "--> statement-breakpoint",
  )[1];
  await client.transaction([prefix(), client.query(scopeInvoiceLifecycle(preflight))]);
}
export async function applyHistoryIndexMigration() {
  const statements = readFileSync("drizzle/0053_history_cursor_indexes.sql", "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((statement) => {
      if (/\bpublic\.|"public"\./.test(statement)) throw new Error("Unsafe history fixture scope.");
      return client.query(
        statement.replace(/ON "(\w+)"/g, (_match, name: string) => `ON ${table(name)}`),
      );
    });
  await client.transaction([prefix(), ...statements]);
}
export async function reset() {
  const statements = [`drop trigger if exists cf024_reject_delete on ${table("session")}`];
  for (const name of [
    "user",
    "status_components",
    "status_incident_updates",
    "api_idempotency_keys",
    "clients",
    "projects",
    "tasks",
    "billing_webhook_events",
    "billing_event_effects",
    "billing_resource_claims",
    "subscriptions",
    "invoices",
    "usage_counters",
    "project_files",
    "task_comments",
    "file_upload_intents",
    "task_assignees",
    "task_audit_logs",
    "domain_events",
    "domain_deliveries",
    "audit_logs",
    "notifications",
  ])
    statements.push(`alter table ${table(name)} drop constraint if exists cf024_reject`);
  statements.push(
    `truncate ${tables.map((source) => table(getTableConfig(source).name)).join(",")} cascade`,
  );
  await client.transaction(statements.map((statement) => client.query(statement)));
}
export async function cleanup() {
  assertSchema();
  if (created) await raw(`drop schema ${quote(schema)} cascade`);
  created = false;
}
