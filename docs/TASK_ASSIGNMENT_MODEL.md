# Task ownership model (CF-037)

`task_assignees` stores the complete membership of a task. The compatibility
column `tasks.assignee_user_id` designates one primary member. PostgreSQL enforces
that an empty set has a null primary and a nonempty set contains its nonnull
primary. The primary is returned first; secondary ordering is deterministic by
assignment creation time and user ID. Secondary members participate in filters
and notifications just like the primary.

## Write contracts

- Omit assignment fields on ordinary task edits to preserve ownership. The task
  schema preserves omission rather than defaulting it to null.
- `assigneeUserIds: string[]` on task creation or editing replaces the full set.
  The first distinct ID becomes primary; `[]` clears ownership. Validation uses
  the same explicit, bounded ID array as the dedicated assignee endpoint.
- If both `assigneeUserId` and `assigneeUserIds` are supplied, the scalar must
  match the first distinct ID, or null for an empty set. Conflicts return 422.
- A legacy scalar-only primary edit promotes an existing member or adds a new
  primary while retaining the other members. An explicit null clears the entire
  set. An unchanged primary is a no-op. To remove specific members, replace the
  complete set instead.
- `PATCH /api/tasks/:id/assignees` retains CF-036's full replacement contract.
  General task edits and assignment changes now commit in one Neon HTTP batch.
  Failure of an assignment or its audit insert rolls the task field update back.

Task creation, including v1 API creation, automatically creates the primary's
membership through a database trigger. Creation with a full set uses the same
atomic replacement function as editing. The task detail sheet sends one request
for field/assignment changes. Unchanged assignments are omitted, based on the
editor's initial selection; a background refresh does not make an untouched
selection an assignment edit. Discard/reset establishes a fresh baseline.
Status and project move controls also omit assignment fields.

## Database and concurrency

Migration `0044_task_assignment_invariant.sql` adds primary-membership
synchronization, active member admission and deferred constraint triggers. New
memberships must belong to the task's workspace and an active, nonsuspended,
nondeleted user. Membership/user locks protect that eligibility through commit.
Deferred checks allow a replacement's temporary intermediate state while
rejecting a committed missing primary or a nonempty set with null primary.
Direct SQL cannot delete a primary membership without updating the primary in
the same transaction. Direct compatibility-column writes synchronize membership.

The CF-036 replacement function remains one atomic, task-locked SQL operation.
It now returns the exact newly added IDs captured under that lock. The legacy
primary function locks the task before constructing its preserved set, so it
cannot rebuild ownership from a stale JavaScript read. Ordinary edits lock/update
the task and run any replacement inside one batch. No callback transaction or
separate connection pool is used.

Concurrent explicit assignment edits use database task-lock order; the last
replacement wins as a complete set. There is no optimistic version token or
request retry deduplication. Raw SQL bulk operations can still encounter normal
PostgreSQL deadlock/serialization failures, which abort the transaction rather
than committing drift. Functions use invoker rights; application authentication
and task/project permissions remain required.

## Reads, filters and notifications

List and detail responses expose the complete set with the designated primary
first. The v1 list adds `assigneeUserIds` while retaining its scalar field. Slack
and Teams' scalar assignee labels continue to mean the designated primary.

`GET /api/tasks?assigneeUserId=<id>` accepts repeated parameters with any-member
semantics, using the join table before counting and pagination. The task board's
assignee filter passes these IDs to that query; project-local filtering already
uses the full set. Other existing board pagination/filter limitations are not
changed by this task.

Normal task creation and assignment replacement notify newly added members;
promotion, removal, clearing and reordering do not resend assignment mail.
Status and comment notifications target the full current set, excluding the
actor. Delivery resolves only active members with eligible user accounts, so
later revocation/suspension prevents delivery without erasing historical task
ownership. Due/overdue reminders already consume the join table and retain their
additional reporter recipient. Mention notifications remain a separate event.
V1 creation retains its existing webhook/audit behavior; it does not synthesize
an interactive user or assignment email sender.

In-app/email delivery remains best effort after commit. Failures are logged and
do not roll back saved ownership; no durable outbox or exactly-once delivery is
claimed. Assignment additions come from the committed operation, while status
and comment recipients are resolved from current membership after the write.

## Migration and verification

Run `npm run db:migrate` before deploying the API/UI changes and drain old task
writers during rollout. Migration 0044 preserves the union of historical primary
and join-table ownership. A primary-only task gains its membership; a join-only
task gets a deterministic primary; conflicting representations retain both
members. Existing inactive members remain historical assignments. Existing task
timestamps and audit history are not rewritten. Missing tenant memberships or
orphan task references stop migration for explicit reconciliation.

Application services still validate references before writing; the database
checks new assignment admission again. Later member removal does not implicitly
delete historical assignments. Complete-set edits must remove any recipients
who no longer satisfy eligibility. The primary/full-set invariant remains valid
through ordinary edits, direct inserts, replacement, rollback and task deletion.

`tests/integration/task-assignees.test.ts` runs actual Neon HTTP statements,
transactions, triggers and migration SQL in an isolated schema. It covers legacy
backfill/preflight, zero/one/multiple creation, v1 creation, reads, secondary
filters, primary promotion/clearing, omitted fields, combined saves, rollback,
concurrent replacement, direct-write guards and notification recipients. Identity
context, external delivery and read-only quota preparation are test dependencies;
the database's actual quota triggers remain enabled. UI control/authorization
tests and application/integration typechecks supplement these cases.
