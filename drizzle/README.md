# Database migrations

Drizzle-Kit is the source of truth for schema changes. Every migration goes
through `npm run db:generate -- --name <semantic_name>` and is committed
together with the schema change that produced it.

## Naming convention

**Always pass `--name`.** Drizzle's auto-generated names (e.g.
`0011_parallel_terror.sql`) tell future readers and on-call engineers
nothing. The newer migrations in this folder use semantic names
(`0008_add_role_permissions_config.sql`,
`0010_add_onboarding_completed_at.sql`) - all new ones should follow that
pattern. There is no automated guard - this is a code-review rule.

Format: `<verb>_<subject>` in snake_case, present tense, no leading article.

| Good                             | Bad               |
| -------------------------------- | ----------------- |
| `add_invoice_tax_breakdown`      | `update_invoices` |
| `drop_unused_rate_limit_buckets` | `cleanup`         |
| `index_subscriptions_by_org`     | `add_index`       |
| `backfill_user_deletion_columns` | `fix_users`       |

Common verbs: `add`, `drop`, `rename`, `index`, `backfill`, `migrate`,
`relax`, `tighten`.

## Procedure

1. Edit the schema in `db/schemas/*.ts`.
2. Run `npm run db:generate -- --name <semantic_name>`. Drizzle writes the
   `.sql` file and updates `meta/_journal.json`.
3. Read the generated SQL. If it does anything destructive (drops a column,
   alters a NOT NULL constraint, changes a default), add a comment block at
   the top of the file explaining the why and any backfill plan.
4. Commit the schema change AND the migration in the same commit.
5. Apply with `npm run db:migrate` (CI / production) or `npm run db:push`
   (local dev iteration only - `push` skips migration files and is unsafe
   to use against shared databases).

## Reviewing migrations in PRs

A reviewer should be able to read just the migration file's name and the
SQL inside and understand what changed and why. If the name doesn't tell
them, push back on it.

## Historical migrations

The earlier `<adjective>_<noun>` files (`0011_parallel_terror.sql`,
`0014_powerful_hercules.sql`, etc.) predate this convention. They are NOT
renamed in place - the file names are part of the applied-migrations
history that production tracks via `meta/_journal.json`. Renaming them
would re-apply against any database that has already run them. Leave them
alone; the rule applies forward only.

## CF-013: task relationship constraints (0032)

`0032_add_task_relationship_integrity.sql` creates referenced unique keys
before the composite foreign keys. The generated SQL was reordered because
foreign keys cannot reference unique indexes that do not exist yet.
The keys bind tasks to projects/columns in the same organization, and parents
to children in the same organization and project. A check rejects self-parenting.
Existing single-column cascade/set-null references remain in place.
The composite foreign keys are deferred to transaction commit so their checks
run after those existing cascade/set-null actions. Deferrability and staged
validation are intentionally recorded in the SQL migration; Drizzle's schema
builder does not expose these attributes.

The four constraints are added `NOT VALID`: new/changed references are enforced
after migration, while historical rows are preserved for review. Before applying,
review all pending migrations and run the read-only audit in
`scripts/sql/task-relationship-preflight.sql` against the intended database.
Do not use `db:push` for this staged deployment; it skips the migration's safeguards.

After applying and deliberately repairing any reported static violations, run:

```sql
ALTER TABLE tasks VALIDATE CONSTRAINT tasks_project_org_fk;
ALTER TABLE tasks VALIDATE CONSTRAINT tasks_column_org_fk;
ALTER TABLE tasks VALIDATE CONSTRAINT tasks_parent_project_org_fk;
ALTER TABLE tasks VALIDATE CONSTRAINT tasks_not_own_parent;
```

The preflight also reports assignees without a workspace membership. Review these
separately; membership activity, account suspension and soft deletion are checked
by the application on assignment, rather than by these foreign keys. A historical
assignee can legitimately become inactive later. Neither the migration nor the
preflight deletes, reassigns or repairs existing records. Applying/validating 0032
against the live database is a separate deployment step.

## CF-016: time-entry consistency (0033)

`0033_add_time_entry_relationship_integrity.sql` depends on 0032's unique
project/task keys. Review both migrations and run
`scripts/sql/time-entry-relationship-preflight.sql` before rollout. The new
composite foreign keys bind time entries to a project in the same organization
and, when a task is present, to that task's organization and project. A positive
duration check also applies. Foreign keys are deferred to commit to preserve
existing cascade/set-null actions. All three constraints are `NOT VALID` so
historical mismatches can be reviewed without silent repair or lost work.

After deliberate repair of any reported violations, validate explicitly:

```sql
ALTER TABLE time_entries VALIDATE CONSTRAINT time_entries_project_org_fk;
ALTER TABLE time_entries VALIDATE CONSTRAINT time_entries_task_project_org_fk;
ALTER TABLE time_entries VALIDATE CONSTRAINT time_entries_positive_minutes;
```

Application reads omit malformed project/task links and nonpositive entries
from lists and totals; the underlying records are retained. Valid historical
hours remain included after soft deletion, with deleted project/task names masked. Project
moves are rejected for tasks with logged time, so they cannot strand historical
entries under a different project. Moving a task together with its history is
not implemented. Read the pending migration list before applying to any environment.

Rollout record (2026-11-21): at the user's request, the configured database received
0032 and 0033 through `npm run db:migrate`. Both preflights reported zero violations;
all seven new constraints were explicitly validated, then confirmed validated by
a fresh catalog query. The migration ledger matched both local file hashes and
showed no pending migrations. No historical data repair or deletion was needed.
This record describes that configured database only; other environments still
require their own preflight, migration and validation.

## CF-018: invoice client relationship (0034)

`0034_add_invoice_client_integrity.sql` creates the clients `(id, organization_id)`
unique key before a composite invoice/client foreign key, with a supporting
invoice index. The FK is `NOT VALID` so historical malformed links remain for
deliberate review; new/changed links are enforced after application. It is
deferred to commit so organization cascade deletion can finish on both tables.
Null client references remain supported for Stripe subscription invoices.
Clients referenced by invoices cannot be hard-deleted independently; soft
deletion remains supported and retains the invoice history.

Before rollout, review all pending migrations and run the read-only
`scripts/sql/invoice-client-relationship-preflight.sql`. Repair reported foreign
or missing links deliberately; do not delete financial history automatically.
Null references and same-organization soft-deleted clients are informational,
not FK violations. After application and any repairs, validate explicitly:

```sql
ALTER TABLE invoices VALIDATE CONSTRAINT invoices_client_org_fk;
```

Application list/detail/PDF/search joins mask unavailable client details and IDs
without removing historical invoices. New assignments require an undeleted
client in the active organization. An update that omits `clientId` preserves
the stored relationship, allowing unrelated edits to historical records; it
does not silently repair a malformed link. Full financial recipient snapshots
are outside this change. Migration 0034 is prepared, not applied or validated
by the CF-018 source change. Do not use `db:push` for staged rollout.

Rollout update (2026-11-22): `npm.cmd run db:migrate` subsequently completed
successfully against the configured database at the user's request, applying 0034. The FK remains `NOT VALID`; historical preflight/repair and explicit
constraint validation are still pending. No historical data was repaired or
deleted. Use `npm run db:migrate` (`npm.cmd` on Windows) for future migrations.

## CF-053: tenant relationship boundaries (0051)

Migration 0051 was **applied on 2026-12-02** using `npm.cmd run db:migrate` at the user's request. Postflight verified the exact hash, nine validated/deferrable/initially-deferred constraints, zero relationship violations and zero pending repository migrations. Covered tables retain disabled/unforced RLS. No database roles were changed.

For other environments, it adds nine validated composite
foreign keys across work and billing. Run the read-only
`scripts/sql/tenant-relationship-preflight.sql` first. Nonzero counts require
deliberate ownership review and repair; the migration aborts without rewriting
or deleting historical records. It locks affected tables during its preflight
and constraint installation, with a 5-second lock timeout and 60-second statement
timeout. Schedule a maintenance window or retry after a safe timeout failure.

Apply with `npm run db:migrate`; do not use `db:push` or execute the SQL file
separately. The existing ID cascades are retained, while new constraints are
deferrable to permit those delete actions to finish. New constraints are fully
validated on success. This migration does not enable RLS or alter database roles.
See `docs/TENANT_ISOLATION.md` for exact relationships, role/context rollout and
verification. Previous NOT VALID constraints retain their existing rollout state.

## CF-054: work query indexes (0052)

Migration 0052 was **applied on 2026-12-02** with `npm.cmd run db:migrate` at the user's request. Postflight verified the exact migration hash, all eleven index definitions and valid/ready state, and zero pending repository migrations.

For other environments, it adds eleven measured B-tree
indexes for live tenant ordering/status filters, project relationships,
attachment counts and file ordering. No extension, data rewrite or RLS change is
included. Source definitions in `db/schemas/work.ts` match the migration.

Use `npm run db:migrate` when applying it. These ordinary index builds run in
the Drizzle transaction with a 5-second lock timeout and 60-second statement
timeout; they may block writes while building. Schedule a maintenance window
and retry after a safe timeout failure. Concurrent index builds require a
separate reviewed nontransactional rollout; do not insert CONCURRENTLY into
this migration. Existing indexes are retained.

The page-first task query works before the migration; measured indexed budgets
require its indexes. Run the opt-in performance suite against the target test
database and inspect definitions/validity after rollout. See
`docs/WORK_QUERY_PERFORMANCE.md` and `docs/performance/CF054_QUERY_EVIDENCE.json`.

## CF-055: history cursor indexes (0053)

Migration 0053 was **applied on 2026-12-02** using `npm.cmd run db:migrate` at the user's request. Read-only postflight verified the exact hash and journal timestamp, all eight index definitions/key order/direction/predicates and valid/ready state, and zero pending repository migrations.

For other environments, it adds
eight B-tree indexes for task comments/audit, project/task time entries, portal
tickets, public/all ticket messages and recent ticket events. Source schema
definitions and journal match; existing indexes remain. No data, role or RLS
changes are included.

Use `npm run db:migrate` (`npm.cmd` on Windows) when applying it. These ordinary
index builds run in the Drizzle transaction with a five-second lock timeout and
sixty-second statement timeout and may block writes while building. Plan an
appropriate rollout window; retry a safe timeout failure after review. Do not
use `db:push`, standalone SQL or CONCURRENTLY inside this transaction. Verify
the journal hash and all eight index definitions and valid/ready state afterward.

## CF-060: business invariants (0054)

Migration `0054_business_invariants.sql` was **applied on 2026-12-07** using
`npm.cmd run db:migrate` at the user's request. Read-only postflight verified
the exact migration hash/timestamp, all 54 validated check definitions, the
validated deferred FK and valid/ready unique index. No repository migrations
remain pending, and the postflight audit returned zero findings. It adds 54 validated checks plus a deferred composite
webhook/organization reference and its supporting unique index. The configured
database's read-only preflight reported no violations on 2026-12-07. No records
were repaired or rewritten.

Run `node scripts/check-business-invariants.mjs` before rollout. The migration
repeats that audit while locking affected writers; invalid legacy rows abort
the transaction. Apply using `npm run db:migrate` (`npm.cmd` on Windows).
Plan a maintenance window: the five-second lock timeout and 60-second statement
timeout fail safely, but ordinary index/constraint builds can block writes.
Deploy compatible input validation and drain old writers as appropriate.
Verify all 54 checks, the validated/deferrable FK and valid/ready parent index
after application. See [business invariants](../docs/DATABASE_BUSINESS_INVARIANTS.md)
for accepted domains, deliberate exclusions, audit exit codes and tests.

The PostgreSQL history tests apply this migration only inside disposable schemas.
Bounded queries work before application; index-backed performance requires its
indexes. See `docs/HISTORY_PAGINATION.md` for cursor/response contracts, exact
coverage and verification commands.

## CF-053 follow-through: inert RLS policies (0058, applied 2026-12-11)

`0058_tenant_rls_policies.sql` installs 98 permissive/restrictive policies on 48 tenant-owned tables and the shared `user` identity table. It does not enable/force RLS, change roles/grants or rewrite data. It was **applied to the configured application database on 2026-12-11** using `npm run db:migrate` at the user's request. Postflight verified its exact receipt/hash and all 98 policy shapes. All 141 public tables retain disabled/unforced RLS and unchanged ownership/table grants; roles, existing unrelated policies and 13 checked business-table fingerprints are unchanged. No repository migrations remain pending.

Apply only using `npm run db:migrate` (`npm.cmd` on Windows). Policy generation is frozen to `db/tenant-ownership-v1.mjs` and the 0058 snapshot; future changes need a new version/migration. `node scripts/rls/policies.mjs` checks exact SQL drift. Its bounded lock/statement timeouts fail for a reviewed retry. Installation alone provides no row protection.

Actual activation requires separate tenant/private runtime roles and URLs, all protected tables ENABLE + FORCE, effective-grant review, and staged workflow/rollback evidence. Old partial SQL templates are retired. The configured database also hosts 66 CMS tables outside ClientFlow's 75 modeled tables; do not modify them or grant ALL TABLES privileges. See [RLS rollout](../scripts/rls/README.md).
