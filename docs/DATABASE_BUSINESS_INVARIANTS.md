# Database business invariants (CF-060)

Migration `0054_business_invariants.sql` adds 54 named checks and a composite webhook-delivery foreign key. Earlier work already protects task/time-entry relationships, invoice lifecycle/tax snapshots, monthly usage identity and atomic quota admission. This migration adds the remaining targeted scalar rules and delivery relationship; it does not replace those safeguards or caller authorization.

## Contract

The exact checks are listed in `db/business-invariants.ts`. `db/schemas/business-checks.ts` attaches their static expressions to the Drizzle tables. Schema, migration, audit and snapshot parity is tested. Columns stay text with named CHECK constraints rather than becoming PostgreSQL enums; extending a closed domain still requires a reviewed migration and compatible application deployment.

| Area                     | Rules                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clients/projects/tasks   | Canonical status and priority values; supported project budget types; nonnegative budgets, task estimates and actual minutes. Zero estimates remain compatible with existing command/v1 inputs.                                                                                                                                                                       |
| Board columns            | `todo`, `in_progress`, `testing_qa`, `completed`, or NULL for a custom column. Creation/PATCH normalize older API aliases `in_review`/`done` to the canonical column types. The `none` UI sentinel becomes NULL in the route. Task status remains a separate domain (`todo`, `in_progress`, `review`, `blocked`, `done`); the project task editor uses those choices. |
| Stored files/attachments | Nonnegative byte sizes when present. Existing content/relationship/lifecycle safeguards remain in force.                                                                                                                                                                                                                                                              |
| Organization/access      | Organization states `active`, `suspended`, `deleted`; member states `active`, `suspended`; invitation states `pending`, `accepted`, `revoked`, `expired`; positive optional session timeout.                                                                                                                                                                          |
| Plans/subscriptions      | Nonnegative configured prices, trial days, API-call limits and display order; positive optional seat/project/client caps; nonnegative feature-limit values. NULL remains the unlimited/unset convention. Standard subscription states and both local `monthly`/`yearly` and provider `day`/`week`/`month`/`year` interval spellings are accepted.                     |
| Invoices                 | Manual/provider invoice states include `payment_failed`, `refunded` and `partially_refunded`; nonnegative due/paid/refunded/subtotal amounts and dunning stage. Zero and existing optional NULL amounts remain valid. Existing manual-invoice triggers retain stronger tax, lifecycle and immutability rules.                                                         |
| Support                  | Ticket state/category/priority domains; nonnegative escalation level; `admin`/`user` message author role; supported SLA priorities and positive response/resolution minutes.                                                                                                                                                                                          |
| Webhook deliveries       | Known delivery outcomes and at least one attempted dispatch; webhook ID and organization must reference the same webhook. A unique `(id, organization_id)` parent index supports the FK.                                                                                                                                                                              |
| Status page              | Known component/incident/timeline states and incident impacts; positive optional auto-open delay; nonnegative daily probe counts and average latency; successful checks cannot exceed total checks; uptime is between 0 and 10,000 basis points inclusive.                                                                                                            |

Checks accept SQL NULL for optional columns. Existing NOT NULL declarations still enforce required fields. Zero resource caps are not silently converted to unlimited: plans use NULL for no cap, while a feature limit/API-call allowance can explicitly be zero.

The new FK is `DEFERRABLE INITIALLY DEFERRED`. This allows existing single-column cascades and a transaction deleting both parent and child to finish before the tenant match is checked at commit. A delivery pointing to another tenant or a missing webhook still fails. Existing webhook deletion semantics are retained. Constraint metadata in Drizzle does not encode the deferral detail; the reviewed SQL migration is authoritative, consistent with earlier relationship migrations.

## Legacy audit and rollout

**Migration 0054 was applied to the configured application database on 2026-12-07 using `npm.cmd run db:migrate`.** The read-only configured-database preflight on 2026-12-07 reported no violations. That observation is not a future guarantee: concurrent old writers can introduce invalid rows before rollout, so the migration repeats the audit under locks.

Run the read-only check from the repository root:

```powershell
node scripts/check-business-invariants.mjs
```

It loads the same `.env` database URL convention as Drizzle, opens a read-only transaction with a public-only search path and a 60-second query timeout, and reports only constraint names/counts. Exit codes are 0 for no findings, 1 for violations, and 2 for a configuration/access failure. `scripts/sql/business-invariants-preflight.sql` is the equivalent read-only SQL report. Neither tool edits records or applies migrations.

Review any findings against authoritative records. Correct wrong statuses, amounts or relationships through an approved repair; do not arbitrarily round values, map unknown states, clamp negatives, discard invoices or reassign tenant ownership. Preserve the original records and reconciliation evidence. This task performed no legacy repair.

When applying the migration, use **`npm run db:migrate`** (`npm.cmd run db:migrate` on Windows). The migration sets a five-second lock timeout and 60-second statement timeout, then locks the affected tables in SHARE ROW EXCLUSIVE mode. It audits all selected invariants before creating the new parent index, validated FK and validated checks in the Drizzle migration transaction. A violation or DDL failure rolls back the migration instead of partially upgrading or changing historical rows. These are ordinary index/constraint operations, so schedule a suitable maintenance window for large or busy tables. Do not use `db:push` or run individual migration fragments around the preflight.

Deploy the compatible input validation before, or together with, applying the constraints; drain old writers that emit unsupported values. There is no automatic destructive cleanup and no RLS/role change. After application, verify the journal hash, the 54 validated checks, validated/deferrable FK and supporting valid/ready unique index. A subsequent clean read-only audit verifies stored values, but does not replace catalog verification.

The generated snapshot also synchronizes existing schema metadata from earlier tasks. The SQL deliberately contains only CF-060 additions: earlier tenant FKs and query indexes must not be recreated. The unit suite checks this boundary.

## Verification and limits

`tests/integration/business-invariants.test.ts` creates a random `cf060_<hex>` schema and copies selected public table shapes without application triggers or unrelated foreign keys. It applies the exact migration in that schema. Direct negative writes for every new check must fail without changing the row; positive domain states, zero boundaries and optional NULLs must succeed. Additional cases verify tenant rejection, uniqueness, deferred parent/child deletion compatibility, legacy findings, atomic migration rollback without data repair, and successful reapplication after fixture repair. Teardown validates its owned schema name before dropping it.

This focused harness certifies the new migration/check behavior; the existing tenant-boundary integration suite separately exercises prior application/service relationship protections. The focused unit suite verifies schema/SQL/audit/snapshot alignment, request normalization and related work/invoice behavior. Tests do not certify every possible PostgreSQL privilege, provider event, browser workflow or production workload.

Opt-in database verification uses the same dedicated test database preference as [database transactions](DATABASE_TRANSACTIONS.md):

```powershell
$env:CLIENTFLOW_TRANSACTION_TESTS = '1'
npm run test:integration:transactions -- tests/integration/business-invariants.test.ts tests/integration/tenant-boundaries.test.ts
```

These are targeted invariants, not a universal domain policy. Free-form event/action names, arbitrary JSON payload structure, signed temporary reorder positions, tax JSON semantics, task hierarchy cycles, historical actor membership, custom role keys and durable cleanup references are not newly constrained here. Existing specialized triggers/validation and authorization retain their responsibilities. Checks do not validate state transitions, deduplicate operations, reconstruct historical data or authorize a tenant. Extending a provider state/interval beyond the declared values needs a compatible migration before the new writer is deployed.

Implementation-stage verification (2026-12-07): **88 PostgreSQL integration tests passed** (57 direct invariant/rollout cases and 31 tenant-boundary regressions), and **370 focused unit tests across nine files passed**. Application and transaction/performance typechecks, changed-source ESLint, Drizzle migration checks, formatting and whitespace checks passed. The configured application database preflight ran in a read-only transaction and returned zero findings. Database negative tests applied the migration only inside temporary owned schemas, removed by teardown. No application migration, automatic repair, production build, deployment or dependency change was performed. Migration 0054 was subsequently applied and verified below.

**Migration postflight (2026-12-07):** Applied migration 0054 using `npm.cmd run db:migrate` at the user's request. Read-only verification confirmed all **54 check definitions match and are validated**, the webhook tenant FK is validated/deferrable/initially deferred with the expected columns and delete/update rules, and the supporting unique index has the expected keys and is valid/ready. The journal matches migration hash `59ba4aced6b9d8e2ee7e8a10ce76813febafa9bcf9df1a0802203ffb2c9f1011` and timestamp `1796618893337`; **zero repository migrations remain pending**. The stored-data audit returned **zero findings**. No corrective data repair was performed. **CF-060 is complete.**
