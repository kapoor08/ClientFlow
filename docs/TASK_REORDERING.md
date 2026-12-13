# Atomic task-card reordering (CF-039)

Task-card reordering uses a checked permutation, not independent per-task writes.
The client supplies the relative order it observed at drag start and the new
order of exactly those IDs. One PostgreSQL function locks the tenant's physical
column, validates the current order, and writes the resulting positions in one
statement. A rejected request never leaves a partially updated order.

## Request and concurrency contract

`PATCH /api/tasks/reorder` requires:

```json
{
  "columnId": "column-id",
  "expectedIds": ["task-a", "task-b"],
  "orderedIds": ["task-b", "task-a"]
}
```

Both arrays contain 1–1,000 distinct, nonblank IDs with the same membership.
Identifiers are at most 256 characters and cannot have leading/trailing
whitespace. Missing baselines, duplicate/nonstring IDs, mismatched sets and
unknown fields return 422; malformed JSON returns 400. No IDs are silently
filtered or ignored. Task edit and project read permissions are required.

Migration `0045_atomic_task_reordering.sql` installs
`clientflow_reorder_tasks(text,text,text[],text[])`, a volatile invoker-rights
function. It serializes reorders on the actual tenant-scoped column row before
taking a fresh task snapshot. It locks eligible task rows and their parent
projects, excluding deleted tasks, subtasks, archived/foreign projects, other
columns and other tenants. The database also validates arrays, including their
dimensions/lower bounds, independently of application validation.

The canonical order is position ascending with nulls last, then creation time
descending, then task ID ascending. The default list response uses the same tie
breakers, including retained duplicate/null positions. Callers should obtain
their baseline from that default order. A request updates only position and
`updated_at` for the currently eligible physical-column rows. It normalizes that
snapshot to dense positions `0..N-1`; it does not change status, membership,
project, task fields or quota usage.

The observed relative order of the submitted IDs must match `expectedIds` under
the lock. Otherwise the service returns sanitized HTTP 409 with code
`TASK_ORDER_CONFLICT`. This includes stale membership caused by moved, deleted,
missing, foreign or otherwise unavailable requested tasks, without disclosing
which condition applies. An unavailable column returns 422. PostgreSQL deadlock
and serialization failures also become a refresh/retry conflict; unrelated
database errors are not misclassified.

Concurrent drags from the same changed baseline produce a complete successful
order and a conflict for the stale operation. Disjoint/compatible partial
permutations may both succeed in lock order. This is an optimistic comparison
of the submitted relative order, not a global board revision or timestamp check.
An order that changes and returns to the same observed state is acceptable.

## Filtered views and UI behavior

A filtered/paginated view permutes its submitted tasks within their existing
slots in the complete current order. For example, `[A, hidden, C, D]` with
`expectedIds: [A, C]` and `orderedIds: [C, A]` becomes
`[C, hidden, A, D]`. Hidden tasks retain their relative order and slots. Numerical
positions and `updated_at` are normalized across the eligible column snapshot,
including unsubmitted tasks; hidden identities are not returned to the client.

The board captures visible physical-column IDs at drag start. It sends one
request outside React state updater callbacks, including under Strict Mode.
It prevents overlapping task drag writes, restores canceled previews and
rolls rejected optimistic state back. A fresh server snapshot takes precedence
over a later error callback. The hook cancels obsolete list fetches before the
write and refetches after success or failure. Cross-column previews can return
to their original column correctly, and failed moves also refresh task/detail
state. Synthetic status-fallback cards with no physical column are not reordered
through this endpoint.

## Rollout and limits

Apply the migration with `npm run db:migrate` before deploying the paired
API/client changes. Old reorder payloads without `expectedIds` now fail rather
than silently overwriting a newer order. Drain older reorder writers: the old
per-row service does not participate in this locking/checking protocol.

The migration only installs a function. It does not rewrite existing positions,
timestamps, columns or task data; legacy ranks normalize when a column is
successfully reordered. The function uses the existing Neon HTTP adapter and
does not require callback transactions, an additional pool or extensions.

The guarantee covers task-card reorder operations. Other task creation/move
paths can subsequently introduce legacy/null/duplicate numerical ranks; reads
still have deterministic tie breakers. This is not a global uniqueness
constraint on every task writer, nor an atomic cross-column move-plus-insertion
rank protocol. Normalization locks and updates the eligible column snapshot, so
very large columns may need a separate rank-based design. Board-column ordering
uses a separate endpoint/service and is outside this task-card fix. Network
acknowledgement loss is not proof of rollback; refetch before retrying.

## Verification

The PostgreSQL suite exercises full and partial permutations, concurrent stale
drags, injected statement failure, unavailable/foreign/moved/deleted/subtask and
project scope, legacy ties/nulls, and direct malformed SQL arrays. It runs the
exact migration through real Neon HTTP transactions in isolated schemas. The
existing assignment suite checks compatibility with task integrity triggers.
Unit/API tests cover permissions, strict request parsing, tenant-bound SQL and
sanitized conflicts. React tests inject drag events into the actual page under
Strict Mode to check request count, rollback, cancellation, overlap and fresh
server data; the drag library and network hook are test dependencies. This does
not claim a deployed browser drag test or hosted application rollout.
