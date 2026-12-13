# Monthly usage counters

CF-030 makes each executed usage increment atomic and enforces one row per organization, feature and UTC month. CF-031 subsequently couples normal business inserts and their usage charges through database admission triggers; see `QUOTA_ADMISSION.md`.

CF-059 also aligns the billing summary with that same database-selected month. Previously its local JavaScript month range could show the preceding or following counter despite quota enforcement using UTC.

## Period and write contract

Both `checkMonthlyUsage` and `incrementMonthlyUsage` use the same SQL month expression: `date_trunc('month', statement_timestamp() at time zone 'UTC')`. App/server local time does not select the bucket. An increment belongs to the UTC month in which its SQL statement starts, even if a row-lock wait finishes after midnight. Client request timestamps, operation occurrence timestamps and backdating are not exposed by these methods.

Periods are half-open: `[period_start, period_end)`, with start at UTC midnight on the first and end at the first instant of the next month. The timestamp-without-timezone columns hold UTC values. Month lengths, leap years and year rollover follow PostgreSQL calendar arithmetic.

This is a **UTC calendar-month usage contract for every organization**, including free, trial, monthly and yearly subscriptions. Organization/browser/server timezones and daylight saving changes do not move the reset. Stripe subscription renewal periods determine subscription billing dates, not these activity buckets; upgrading or changing renewal dates does not create a fresh monthly bucket. Workspace timezone settings do not change the quota clock. The billing screen explains the first-of-month 00:00 UTC reset alongside monthly activity.

`getBillingContextForUser`, `checkMonthlyUsage` and `incrementMonthlyUsage` share `utcUsageMonth` from `server/subscription/usage-period.ts`. Billing selects the exact canonical `period_start` instead of a local inclusive date range. Admission/reservation SQL in migration 0039 uses the equivalent explicit UTC expression. No additional migration or historical counter rewrite is needed for CF-059. Different statements can legitimately select different months when they start on opposite sides of midnight; neither a multi-query page read nor a preflight observation freezes the eventual write's month. Dashboard/analytics reporting date ranges are separate from these monthly quota counters.

The unique index is `(organization_id, feature_key, period_start)`. Database checks require canonical month starts, the matching exclusive end and a nonnegative integer count. Reads select that exact unique key; an absent bucket reports zero without inserting a row.

Incrementing is a single `INSERT ... ON CONFLICT ... DO UPDATE`, with `used_value = usage_counters.used_value + 1`. PostgreSQL serializes competing updates to the same bucket. It preserves the existing row ID and creation time and sets the update timestamp from the database statement clock. There is no read/modify/write sequence and no interactive transaction callback. Different organizations, features and months remain independent.

The count remains a PostgreSQL integer. Overflow fails the statement and preserves the prior value; it does not wrap or reset. If product volume requires more than 2,147,483,647 increments per monthly bucket, widen the storage and numeric contract in a separate migration.

## Guarantees and limits

Each committed SQL increment adds one. This does not deduplicate business operations or make retry after a lost acknowledgement safe: the first increment may have committed, and retry can count again. Callers still own idempotency and delivery of metering work.

The standalone meter/check methods remain advisory: a usage check is an observation, not a reservation. Normal task/comment/project-file creation now charges through CF-031's database triggers in the domain transaction, and JavaScript preparation no longer increments asynchronously. Do not add a second manual charge after a guarded INSERT. Caller authorization remains outside this module. Hard admission and project upload reservations are documented in `QUOTA_ADMISSION.md`.

## Migration and existing data

Apply `0038_monthly_usage_integrity.sql` with `npm run db:migrate` (`npm.cmd` on Windows). Drain old usage writers before migration and deploy the new writer/read policy together. An old worker can still overwrite a counter using a value read before the migration; the unique index alone does not fix that old update code.

The migration locks usage writers, rejects duplicate keys, noncanonical starts, negative counts and incompatible ends, then normalizes exact UTC legacy inclusive month ends to the exclusive boundary. It creates the unique index and validates the three checks in the same transaction. A validation failure rolls everything back. Ordinary index creation and validated checks block writers, so plan a maintenance window for a large table.

The configured database preflight found 48 existing rows, zero duplicate groups, zero negative counts and canonical starts/exclusive ends. Migration 0038 was applied on 2026-11-25 using `npm.cmd run db:migrate`. Postflight verified the valid unique index, all three validated checks, no pending migrations and no leftover test schemas. A fingerprint covering every field of all 48 rows remained unchanged. No consolidation, normalization or timezone repair was required in this database.

For another database that fails preflight:

1. Stop old writers and back up the relevant data. Determine which timezone and month convention generated its records.
2. Reconcile duplicate keys and noncanonical periods against authoritative business/usage records. Do not blindly sum duplicates or truncate a timezone-shifted timestamp to a month: prior lost updates cannot be reconstructed reliably from counter snapshots alone.
3. Record the approved repair and preserve necessary history before consolidating rows or assigning canonical UTC periods. Review external references before deliberately removing any counter record.
4. Rerun validation and the migration, then start the new writers. Do not use `db:push` to bypass migration safeguards.

This change neither claims to recover historical lost increments nor deletes prior months. Retention and cost management for accumulated monthly buckets remain operational policy.

## Verification

`tests/integration/monthly-usage.test.ts` uses the actual service, Drizzle compiler and Neon HTTP PostgreSQL execution in the existing isolated-schema harness. It tests concurrent first and existing-row increments, tenant/feature isolation, current-month reads, warning/block reporting, month/year/leap-year boundaries, equivalent instants with different offsets, database constraints, missing-organization rollback, overflow and migration safety.

Boundary cases bind a controlled clock through the real UTC SQL expression, rather than changing the PostgreSQL server clock or mocking database responses. One case also exercises the production statement clock. The harness applies the exact migration only inside its owned synthetic schema; public application records are not modified by tests.

The complete PostgreSQL integration run passed all 115 tests across four files, including all 21 usage cases. The backend/non-TSX run passed 2,324 tests across 59 files. Application/integration typechecks, changed-file lint, formatting and whitespace checks also passed.

See `DATABASE_TRANSACTIONS.md` for the opt-in command, network requirements and isolation limits. Database migration results are also recorded in `CLIENTFLOW_PRODUCTION_ISSUES.md`. No deployment or live user workflow is certified by these tests.

### CF-059 timezone regression coverage

`tests/integration/usage-timezones.test.ts` executes the billing service, counter checks and writes against PostgreSQL. Two synthetic organizations have India and US timezones and off-cycle monthly/yearly subscription periods. Distinct neighboring-month counts prove billing selects the same bucket as quota checks before and after month, year and leap-day rollover. A deliberately skewed application clock also verifies that the database-selected month wins. Only identity lookup, Stripe access and the input clock to the real SQL expression are fixtures; SQL results are not mocked, and Stripe must not be called.

The same suite executes the actual UTC month expression under transaction-local database timezones `UTC`, `Asia/Kolkata` and `America/Los_Angeles`, including equivalent offset instants and a daylight-saving transition. The timezone setting and query share one transaction, and the setting expires at transaction end rather than leaking into a pooled session. The existing monthly-meter suite separately exercises the production `statement_timestamp()` default.

To verify different deployment timezones, start a fresh test process per setting:

```powershell
$cf059PreviousTimezone = $env:TZ
$env:CLIENTFLOW_TRANSACTION_TESTS = '1'
try {
  foreach ($cf059Timezone in @('UTC', 'Asia/Kolkata', 'America/Los_Angeles')) {
    $env:TZ = $cf059Timezone
    npm run test:integration:transactions -- tests/integration/usage-timezones.test.ts
    if ($LASTEXITCODE -ne 0) { throw "Timezone regression failed: $cf059Timezone" }
  }
} finally {
  $env:TZ = $cf059PreviousTimezone
}
```

The same dedicated-test-database preference and isolated-schema safeguards described in `DATABASE_TRANSACTIONS.md` apply. These tests do not change the PostgreSQL server clock or any public organization, subscription or counter data.

Verification (2026-12-07): **63 PostgreSQL integration tests across three files passed under `TZ=UTC`** (21 monthly-meter, 35 quota-admission and seven timezone/billing cases). The seven timezone cases also passed in separate `Asia/Kolkata` and `America/Los_Angeles` runtime processes; all three database-session timezone variants run within each suite. **35 focused unit tests passed**. Application and transaction/performance typechecks, changed-source ESLint, formatting and whitespace checks passed. An earlier unit worker timeout and interrupted runs are not counted as successful verification; the completed runs above supply the evidence. Test configuration and dependencies were unchanged. Tests use synthetic records in isolated schemas, with normal teardown removing their owned schemas. No application migration, public data repair, Stripe request, production build or deployment was performed.
