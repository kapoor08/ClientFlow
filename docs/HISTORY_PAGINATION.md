# History pagination (CF-055)

Implementation date: 2026-12-02. Migration **0053 was applied to the configured database on 2026-12-02** using `npm.cmd run db:migrate` at the user's request. Read-only postflight verified the exact migration hash/journal timestamp, all eight index definitions and valid/ready state, and zero pending migrations.

## Contract and coverage

History reads default to 50 rows and accept an integer `limit` from 1 through 100 and an optional `cursor`. A single sentinel row determines whether another page exists; the sentinel and private database cursor fields never appear in history responses. Duplicate pagination parameters, malformed limits and invalid/cross-scope cursors return 422 through the existing API error boundary. Support server pages redirect invalid pagination to the latest view.

| Surface                                                | Ordering and response                                                                                           |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `GET /api/tasks/:id/comments`                          | `created_at DESC, id DESC`; `{comments, pageInfo}`; comments display chronologically within the selected window |
| `GET /api/tasks/:id/activity`                          | `created_at DESC, id DESC`; `{activity, pageInfo}`                                                              |
| `GET /api/projects/:id/time-entries`                   | `logged_at DESC, id DESC`; `{entries, summary, pageInfo}`                                                       |
| `GET /api/time-entries?taskId=...` or `?projectId=...` | `logged_at DESC, id DESC`; `{entries, totalMinutes, pageInfo}`                                                  |
| `/client-portal/support`                               | `created_at DESC, id DESC`; cursor links and a separate full ticket count                                       |
| Portal and admin ticket detail                         | Newest message window; chronological display within that window; cursor links for older messages                |
| Support stream                                         | At most 100 messages per poll, ascending `created_at, id`, continuing after the last delivered row              |

`pageInfo` is `{hasMore: boolean, nextCursor: string | null}`. Omit the cursor to open the latest window. Follow `nextCursor` until `hasMore` is false. Existing array field names remain; callers that previously assumed complete histories must follow pagination. The old array-returning service methods remain compatibility adapters returning **only the newest 50**. All application callers of those methods have moved to the page methods.

Project summaries and narrow time-entry `totalMinutes` cover the full currently authorized history, independent of the visible window. Totals are separate queries and may change between requests. The org-wide time-entry list keeps its existing bounded page-number contract.

Tickets now use immutable creation order instead of last activity; the page says “Newest tickets first.” New replies update activity without moving tickets between cursor windows. Core workspace client/project/file lists, related project/file lists, portal lists and public v1 lists have explicit final ID ties. Tasks already had matching position/created-time/ID ordering in both page selection and enrichment; that ordering is retained. Offset pagination with mutable sort values does not promise a frozen dataset.

## Cursor semantics and authorization

The versioned base64url JSON position includes a SHA-256 scope identifier, timestamp, ID and creation ceiling. Scope binds the tenant, resource and view (including portal versus admin message visibility). Timestamps retain PostgreSQL's six fractional digits using `to_char`; JavaScript `Date` values are for display, not cursor boundaries. IDs and timestamps are parameter-bound SQL values.

Continuation uses `(sort_timestamp, id) < (cursor_timestamp, cursor_id)` and `created_at <= first_statement_timestamp`. Deleting rows does not shift offsets. Normally timestamped concurrent appends, including newly created time entries with backdated `logged_at`, are excluded from that traversal. Refresh latest to include them.

This is a creation ceiling, **not an MVCC snapshot or export token**. Concurrent edits/deletes, deliberately backdated `created_at`, or a transaction started before the first page that commits later can change subsequent visibility. Records whose sort values change may move. No long-running database transaction is held between HTTP requests.

Cursors are untrusted, unsigned positions, not authorization grants. Clients can construct positions within their authorized history. Every request resolves current permissions and applies existing tenant/resource/lifecycle predicates. A scope hash prevents accidental cursor reuse; it is not a security credential. Portal message queries and each stream batch additionally constrain the parent ticket's organization. Internal notes remain excluded from portal history and streams. Admin adapters still require their existing authenticated platform-admin boundary.

## Browser behavior

React Query caches one active history window (`gcTime: 0`); navigation stores cursor positions, not all history rows. Older/Newer/Latest controls are available for task comments/activity and time entries. Latest comments/activity poll every five seconds; older windows do not poll. Loading and failed reads have retry/navigation controls. A new comment returns to latest. Server-rendered support views provide Older/Latest links; browser Back restores the previous URL.

Older ticket message windows stop live streaming. The latest window sends the exact native timestamp and ID of its newest rendered message to the stream. Subsequent batches continue from actual rows rather than advancing to a polling clock. Client buffers stop at 100 messages, close the stream and offer “Refresh messages.” Refresh loads the latest bounded window. Message navigation preserves the reply draft. Stream cancellation stops further database polling; connection-start authorization remains the existing policy, rather than a new universal session-revocation mechanism.

## Migration and operations

`drizzle/0053_history_cursor_indexes.sql` adds eight B-tree indexes matching comment, audit, project/task time, ticket, public/all message and event history predicates. The schema definitions and journal match. Existing indexes remain. There is no data rewrite, extension, RLS or role change.

Apply when requested with **`npm run db:migrate`** (`npm.cmd run db:migrate` on Windows). Do not use `db:push` or execute the SQL file separately. Ordinary index creation runs in Drizzle's transaction, with a five-second lock timeout and sixty-second statement timeout. It can block writes; schedule an appropriate rollout window. A timeout requires reviewing/retrying the migration, not changing it to `CONCURRENTLY` inside the transaction. The bounded queries work before rollout; index-backed performance requires the migration.

After rollout, verify the journal hash and all eight definitions, predicates, key directions and valid/ready state. Implementation tests applied the indexes only in disposable fixtures. The subsequent user-requested application and configured-database postflight are recorded above.

## Verification

Unit tests cover input/cursor validation, native precision, parameter binding, cross-scope reuse, one-window caching, polling/navigation, support draft retention and the live buffer cap. The opt-in PostgreSQL history suite exercises real services and HTTP envelopes, equal timestamps, microsecond boundaries, concurrent appends and backdated time entries, full totals, current authorization, portal/internal visibility, stream batching/resume, and a complete 5,005-comment traversal. Its captured service query uses `task_comments_history_idx`; related results remain bounded to two business queries for a comment page.

```powershell
npm.cmd test -- --pool=threads --maxWorkers=1 --testTimeout=15000
npm.cmd run typecheck
npm.cmd run typecheck:transactions
$env:CLIENTFLOW_TRANSACTION_TESTS='1'
npm.cmd run test:integration:transactions -- tests/integration/history-pagination.test.ts
```

The database harness creates and removes isolated random schemas and applies 0053 only there. Identity is a fixture; SQL, indexes and service execution use actual PostgreSQL. No production build, deployment, production concurrency load test or universal latency SLA is claimed.

## Remaining scope

This change bounds the histories listed above. Other portal project/task/file/invoice collections and certain related collections still materialize full lists; their new deterministic ties are not pagination. Admin ticket/contact lists retain bounded offset pagination and mutable activity ordering with an ID tie. Admin events retain their existing newest-20 cap. These are separate collection/export or live-list design choices, not a claim that every application read is now cursor-paginated. Continue the production issue register for remaining areas.

Implementation verification: Verification: **3,101 unit tests across 96 files passed in the full run**, followed by **44 focused tests across five files**, including seven additional cases for support buffer/draft behavior, stream transport/cancellation and empty/error time-history navigation. **96 PostgreSQL tests passed across four suites** (16 history cases plus 80 tenant/creation/assignment regressions), using disposable schemas. Application, desktop and transaction/performance typechecks passed. Changed-source lint has zero errors; the nine TaskDetailSheet warnings match HEAD exactly by count and rule. Formatting and whitespace checks passed. No production build or deployment is claimed.
