# UTC business timestamps (CF-106)

Existing business `timestamp without time zone` columns represent UTC wall time.
Drizzle reads these values as UTC JavaScript dates. A PostgreSQL session timezone
must not change their meaning. API dates and six-digit history cursor positions
retain their existing formats.

`db/utc-timestamps.ts` defines two separate expressions:

- `now() at time zone 'UTC'` for shared business creation/update defaults,
  time-entry `logged_at` and support-ticket `last_activity_at`.
- `clock_timestamp() at time zone 'UTC'` for idempotency claim creation,
  five-minute leases, expiration comparisons, commit fencing and 24-hour replay
  expiration. Time spent waiting for a lock counts against the lease.

Explicit JavaScript dates retain UTC serialization. The existing `updatedAt`
application update hook remains unchanged. History readers already capture UTC
statement time and compare timezone-less cursor positions; they require no second
conversion.

## Migration and scope

`0057_utc_timestamp_defaults.sql` changes 99 defaults across 62 business tables.
It affects future omitted-column inserts only. It contains no historical data
update, column-type conversion or deletion. Lock and statement timeouts are
bounded; acquiring table locks can still contend with application traffic.
This ALTER DEFAULT migration is outside the automatic nullable-expand lane.
Review and schedule it using the database release runbook, then apply with
`npm run db:migrate`. Deploy code and defaults together. At implementation,
disposable fixture execution is separate from application database execution,
which was applied and verified on 2026-12-10 using `npm run db:migrate`.

Independent Better Auth defaults, every historical trigger's update expression
and genuine `timestamptz` clocks such as domain-outbox scheduling are outside
this scope. Their storage contracts must be evaluated separately. Setting the
database role timezone to UTC is operational defense, not a substitute for
explicit expressions.

## Historical review

Timezone-less values contain no record of the writer's timezone. Values written
before this fix may include a local offset. Shifting every value by today's
session offset cannot reconstruct the original instants safely. The migration
leaves them intact. Correlate configuration history, deployment cohorts and
trusted external event timestamps before proposing a historical repair.

Read-only aggregate triage, without exporting customer records:

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
SELECT 'task_comments' AS source, count(*) AS future_created
FROM task_comments WHERE created_at > (clock_timestamp() AT TIME ZONE 'UTC') + interval '1 minute'
UNION ALL
SELECT 'task_audit_logs', count(*) FROM task_audit_logs
WHERE created_at > (clock_timestamp() AT TIME ZONE 'UTC') + interval '1 minute'
UNION ALL
SELECT 'time_entries', count(*) FROM time_entries
WHERE created_at > (clock_timestamp() AT TIME ZONE 'UTC') + interval '1 minute'
UNION ALL
SELECT 'support_tickets', count(*) FROM support_tickets
WHERE created_at > (clock_timestamp() AT TIME ZONE 'UTC') + interval '1 minute'
UNION ALL
SELECT 'support_ticket_messages', count(*) FROM support_ticket_messages
WHERE created_at > (clock_timestamp() AT TIME ZONE 'UTC') + interval '1 minute'
UNION ALL
SELECT 'support_ticket_events', count(*) FROM support_ticket_events
WHERE created_at > (clock_timestamp() AT TIME ZONE 'UTC') + interval '1 minute';
ROLLBACK;
```

Counts are signals, not proof of corruption or of correctness. Negative offsets
can put incorrect values in the past. Large tables may exceed the timeout; use
a bounded indexed deployment cohort instead of indiscriminately raising limits.
`logged_at` can intentionally describe past work.

Reconcile uncertain old idempotency operations against their business results
before retrying. Do not bulk-delete/reset keys. Null expiry and unverifiable live
legacy fingerprints remain fail closed. Correct clocks cannot undo an earlier
incorrect expiry or a duplicate already committed. Any repair needs separately
reviewed provenance, backup and verification.

## Regression scope

Transaction tests explicitly set transaction-local `TimeZone` for raw SQL and
real Neon HTTP Drizzle operations under UTC, Asia/Kolkata and America/Los_Angeles.
They cover legacy leases, pending ownership, expiry, atomic commit/replay, history
appends, microsecond cursors and UTC date round trips. A separate real-client
database suite checks six history families' defaults with the complete migration
chain and production triggers enabled. These are local disposable PostgreSQL
checks, not hosted deployment evidence.

With the disposable PostgreSQL prerequisites and opt-in from
[database transactions](DATABASE_TRANSACTIONS.md), reproduce the focused matrix
with `node scripts/database-tests/run.mjs --timezones`. Each timezone gets a
fresh migrated owned database; the fixed selector runs all three affected test
files without arbitrary caller filters. Run `node scripts/database-tests/run.mjs` separately
for the complete real-client database suite and its production-trigger checks.
