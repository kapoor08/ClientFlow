import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { neon } from "@neondatabase/serverless";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { BUSINESS_INVARIANTS } from "@/db/business-invariants";

if (process.env.CLIENTFLOW_TRANSACTION_TESTS !== "1")
  throw new Error("Set CLIENTFLOW_TRANSACTION_TESTS=1 for isolated database tests.");
const url =
  process.env.CLIENTFLOW_TRANSACTION_TEST_DATABASE_URL ||
  process.env.NEON_DATABASE_URL ||
  process.env.DATABASE_URL;
if (!url) throw new Error("A Neon HTTP database URL is required.");
const client = neon(url);
const schema = `cf060_${randomUUID().replaceAll("-", "")}`;
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const table = (name: string) => `${quote(schema)}.${quote(name)}`;
const raw = (query: string, params: unknown[] = []) => client.query(query, params);
let created = false;
const fixtures: Record<string, Record<string, string>> = {
  clients: { organization_id: "'org'", name: "'Client'", status: "'active'" },
  projects: {
    organization_id: "'org'",
    client_id: "'base'",
    name: "'Project'",
    status: "'planning'",
    budget_cents: "0",
  },
  tasks: {
    organization_id: "'org'",
    project_id: "'base'",
    title: "'Task'",
    status: "'todo'",
    estimate_minutes: "1",
    actual_minutes: "0",
  },
  task_board_columns: { organization_id: "'org'", name: "'Custom column'" },
  project_files: {
    organization_id: "'org'",
    project_id: "'base'",
    storage_key: "'base'",
    storage_url: "'https://example.test/a'",
    file_name: "'a'",
    size_bytes: "0",
  },
  task_attachments: {
    organization_id: "'org'",
    task_id: "'base'",
    storage_provider: "'cloudinary'",
    storage_key: "'a'",
    file_name: "'a'",
    size_bytes: "0",
  },
  organizations: { name: "'Organization'", slug: "'fixture'" },
  organization_settings: { organization_id: "'org'" },
  organization_memberships: {
    organization_id: "'org'",
    user_id: "'user'",
    role_id: "'role'",
    status: "'active'",
  },
  organization_invitations: {
    organization_id: "'org'",
    email: "'synthetic@example.test'",
    role_id: "'role'",
    token_hash: "'fixture'",
    status: "'pending'",
    expires_at: "now()+interval '1 day'",
  },
  subscriptions: { organization_id: "'org'", plan_id: "'base'", status: "'active'" },
  plans: { name: "'Plan'", code: "'fixture'" },
  plan_feature_limits: { plan_id: "'base'", feature_key: "'fixture'" },
  invoices: {
    organization_id: "'org'",
    status: "'paid'",
    amount_due_cents: "0",
    amount_paid_cents: "0",
    subtotal_cents: "0",
  },
  support_tickets: {
    organization_id: "'org'",
    created_by_user_id: "'user'",
    subject: "'Support'",
    description: "'Description'",
    category: "'general'",
  },
  support_ticket_messages: {
    ticket_id: "'base'",
    author_user_id: "'user'",
    author_role: "'user'",
    body: "'Message'",
  },
  support_sla_config: {
    organization_id: "'org'",
    priority: "'normal'",
    first_response_minutes: "1",
    resolution_minutes: "1",
  },
  outbound_webhooks: {
    organization_id: "'org'",
    name: "'Hook'",
    url: "'https://example.test/hook'",
    secret: "'synthetic'",
  },
  outbound_webhook_deliveries: {
    organization_id: "'org'",
    webhook_id: "'base'",
    event: "'fixture'",
    payload: "'{}'::jsonb",
    status: "'delivered'",
    attempts: "1",
  },
  status_components: { name: "'Service'", slug: "'fixture'", probe_config: "'{}'::jsonb" },
  status_incidents: {
    title: "'Incident'",
    slug: "'fixture'",
    current_state: "'investigating'",
    impact: "'none'",
  },
  status_incident_updates: {
    incident_id: "'base'",
    body: "'Update'",
    state_at_post: "'investigating'",
  },
  status_check_daily_rollups: {
    component_id: "'base'",
    date: "timestamp '2026-12-01'",
    total_checks: "1",
    successful_checks: "1",
    uptime_bp: "10000",
    worst_state_on_day: "'operational'",
  },
};
const statements = readFileSync("drizzle/0054_business_invariants.sql", "utf8")
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);
function scoped(statement: string) {
  const result = statement.replaceAll('"public".', `${quote(schema)}.`);
  if (/\bpublic\.|"public"\./.test(result)) throw new Error("Unscoped migration reference.");
  return result;
}
async function migrate() {
  await client.transaction([
    client.query("select set_config('search_path', $1, true)", [schema]),
    ...statements.map((statement) => client.query(scoped(statement))),
  ]);
}
async function preflight() {
  const audit = readFileSync("scripts/sql/business-invariants-preflight.sql", "utf8");
  const result = await client.transaction([
    client.query("select set_config('search_path', $1, true)", [schema]),
    client.query(audit),
  ]);
  return result[1];
}
async function seed(name: string, id = "base", overrides: Record<string, string> = {}) {
  const values = { id: `'${id}'`, ...fixtures[name], ...overrides };
  await raw(
    `insert into ${table(name)} (${Object.keys(values).map(quote).join(",")}) values (${Object.values(values).join(",")})`,
  );
}
async function update(name: string, values: Record<string, string>) {
  await raw(
    `update ${table(name)} set ${Object.entries(values)
      .map(([column, value]) => `${quote(column)}=${value}`)
      .join(",")} where id='base'`,
  );
}
beforeAll(async () => {
  await raw(`create schema ${quote(schema)}`);
  created = true;
  for (const name of Object.keys(fixtures))
    await raw(
      `create table ${table(name)} (like public.${quote(name)} including defaults including constraints)`,
    );
  // Test the upgrade even when the source database already has CF-060 checks.
  for (const rule of BUSINESS_INVARIANTS)
    await raw(`alter table ${table(rule.table)} drop constraint if exists ${quote(rule.name)}`);
  for (const name of Object.keys(fixtures)) await seed(name);
  await migrate();
});
afterAll(async () => {
  if (!/^cf060_[a-f0-9]{32}$/.test(schema)) throw new Error("Unsafe test schema cleanup.");
  if (created) await raw(`drop schema ${quote(schema)} cascade`);
});

describe("CF-060 direct PostgreSQL invariants", () => {
  it.each(BUSINESS_INVARIANTS)("rejects invalid $name without changing its row", async (rule) => {
    const [before] = await raw(
      `select to_jsonb(t) as row from ${table(rule.table)} t where id='base'`,
    );
    const column = rule.expression.match(/^"([^"]+)"/)?.[1];
    if (!column) throw new Error("Missing test input column.");
    const minimum = rule.expression.match(/>= (\d+)$/);
    const invalid =
      rule.name === "cf060_rollup_success_total"
        ? { successful_checks: "2", total_checks: "1" }
        : {
            [column]: minimum
              ? String(Number(minimum[1]) - 1)
              : rule.name === "cf060_rollup_uptime_range"
                ? "10001"
                : "'invalid_cf060_value'",
          };
    // A negative total also violates successes <= total. PostgreSQL may report
    // either overlapping check; the catalog assertion below verifies both exist.
    await expect(update(rule.table, invalid)).rejects.toMatchObject(
      rule.name === "cf060_status_check_daily_rollups_total_checks"
        ? { code: "23514" }
        : { code: "23514", constraint: rule.name },
    );
    const [after] = await raw(
      `select to_jsonb(t) as row from ${table(rule.table)} t where id='base'`,
    );
    expect(after).toEqual(before);
  });

  it("allows all declared domain states, numeric lower bounds and optional nulls", async () => {
    await update("status_check_daily_rollups", { successful_checks: "0", total_checks: "0" });
    for (const rule of BUSINESS_INVARIANTS) {
      const column = rule.expression.match(/^"([^"]+)"/)?.[1];
      if (!column) throw new Error("Missing column.");
      const states = rule.expression.match(/ IN \((.+)\)$/)?.[1].split(",");
      const minimum = rule.expression.match(/>= (\d+)$/)?.[1];
      for (const value of states ?? (minimum ? [minimum] : []))
        await update(rule.table, { [column]: value });
    }
    for (const [name, columns] of [
      ["projects", ["priority", "budget_type", "budget_cents"]],
      ["tasks", ["priority", "estimate_minutes", "actual_minutes"]],
      ["plans", ["max_seats", "monthly_price_cents"]],
      ["subscriptions", ["billing_cycle"]],
    ] as const)
      await update(name, Object.fromEntries(columns.map((column) => [column, "NULL"])));
  });

  it("rejects cross-tenant deliveries, duplicate parent identity and preserves cascade compatibility", async () => {
    await expect(
      seed("outbound_webhook_deliveries", "foreign", { organization_id: "'other-org'" }),
    ).rejects.toMatchObject({ code: "23503", constraint: "webhook_deliveries_webhook_org_fk" });
    await expect(seed("outbound_webhooks", "base")).rejects.toMatchObject({ code: "23505" });
    // Simulate the existing single-column cascade: both deletes commit together.
    await client.transaction([
      client.query(`delete from ${table("outbound_webhooks")} where id='base'`),
      client.query(`delete from ${table("outbound_webhook_deliveries")} where webhook_id='base'`),
    ]);
    await seed("outbound_webhooks");
    await seed("outbound_webhook_deliveries");
  });

  it("preflight reports legacy violations and migration rolls back without repairing rows", async () => {
    // Recreate the old shape only inside this schema, then run the exact migration.
    for (const rule of BUSINESS_INVARIANTS)
      await raw(`alter table ${table(rule.table)} drop constraint ${quote(rule.name)}`);
    await raw(
      `alter table ${table("outbound_webhook_deliveries")} drop constraint "webhook_deliveries_webhook_org_fk"`,
    );
    await raw(`drop index ${table("outbound_webhooks_id_org_unique")}`);
    await update("projects", { budget_cents: "-1" });
    await update("outbound_webhook_deliveries", { organization_id: "'other-org'" });
    const findings = await preflight();
    expect(findings.map((row) => row.invariant)).toEqual(
      expect.arrayContaining(["cf060_projects_budget_cents", "webhook_deliveries_webhook_org_fk"]),
    );
    await expect(migrate()).rejects.toThrow("CF060_BUSINESS_PREFLIGHT");
    expect(
      (await raw(`select budget_cents from ${table("projects")} where id='base'`))[0].budget_cents,
    ).toBe(-1);
    expect(
      (
        await raw(
          "select count(*)::int as count from pg_constraint where connamespace=$1::regnamespace and conname like 'cf060_%'",
          [schema],
        )
      )[0].count,
    ).toBe(0);
    await update("projects", { budget_cents: "0" });
    await update("outbound_webhook_deliveries", { organization_id: "'org'" });
    await migrate();
    expect(await preflight()).toEqual([]);
    const [state] = await raw(
      "select count(*)::int as count, bool_and(convalidated) as validated from pg_constraint where connamespace=$1::regnamespace and conname like 'cf060_%'",
      [schema],
    );
    expect(state).toEqual({ count: BUSINESS_INVARIANTS.length, validated: true });
  });
});
