# Platform audit feed

`/admin/audit-logs` combines `platform_admin_actions` and workspace `audit_logs`. The admin layout protects the page; `/api/admin/audit-logs/export` independently requires a platform-admin session. Neither source is exposed through a public or workspace audit endpoint by this change.

## Reading records

- **Source** identifies platform-admin actions or workspace activity. Rows use source-prefixed IDs so matching IDs in the two tables remain separate.
- **Target** includes the entity type and full entity ID. Actor name/email and organization are joined where available; system or missing actor/organization data does not remove the event.
- **Details** show the reason and reviewed before/after fields. Older records that stored a reason in their after snapshot remain readable. Missing reasons and snapshots are not reconstructed.
- **Recorded** means the event exists, without claiming its operation succeeded. Most legacy writers do not persist an outcome. **Completed** is shown when an explicit completed outcome was recorded; new atomic status-component mutations use this marker for the database change.
- Times and date-range boundaries are UTC. Start and end dates are inclusive calendar dates. Invalid dates, reversed ranges and unknown sources are rejected.

List and export share query, source, actor, entity and date filters. Ordering is newest first with the source-prefixed ID as a deterministic tie breaker. List reads use bounded pagination. CSV exports contain up to 10,000 matching events, preserve active filters and are served with `Cache-Control: no-store`.

## Data projection and CSV safety

`server/admin/audit-projection.ts` defines the scalar field allowlist used before records leave the server. Unknown/nested fields, probe configuration, URLs, credentials, raw keys and tokens are not copied from snapshot/metadata fields. Reasons are displayed as operator-authored text with a 500-character display bound; this is a field projection, not an arbitrary-text secret detector. Do not enter credentials in names or reasons.

The CSV uses the same projection as the UI, quotes commas/newlines/quotes and neutralizes spreadsheet formula prefixes. Adding an audit field to the database does not automatically expose it in the UI or export; new display fields require an explicit projection review.

## Status-component writes

Create, update, active-state toggle and delete combine their mutation and audit insert in one PostgreSQL statement. Update/toggle capture and lock the old row before recording reviewed before/after state. Reorder runs its row changes and corresponding records in one transaction batch. If an audit insert fails, those component changes roll back. Missing or forbidden mutations do not create phantom success events.

Recorded fields cover name, slug, active state, display order, automatic-incident threshold and probe kind. Probe URLs, headers, environment-variable selectors and bodies are excluded from snapshots. Infrastructure failures produce a generic UI error and a registered diagnostic rather than returning SQL parameters.

This change adds visibility for existing admin writers; it does not retroactively make every legacy writer atomic, prove old outcomes, log every failed attempt, backfill omitted history, or introduce a tamper-evident external audit store. Existing separate provider/database operations retain their documented reconciliation limits.

## Verification

`tests/database/admin-audit-feed.test.ts` uses guarded disposable PostgreSQL to verify combined records, source collisions, stable pagination, UTC/date validation, shared filters/export, export cap, CSV safety, private-field exclusion, permissions, all five component mutation types and rollback on audit failure. `tests/unit/admin-audit-ui.test.tsx` checks details, outcome wording and filtered export links. Browser verification uses synthetic accounts and checks both sources, CSV output, export denial for an organization owner and a real synthetic component creation appearing in the feed.
