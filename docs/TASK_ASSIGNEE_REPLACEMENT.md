# Atomic task assignee replacement (CF-036)

`PATCH /api/tasks/:id/assignees` replaces the entire multi-assignee set. Send
`{ "userIds": ["user-id"] }`; an explicit empty array clears the set. Missing
arrays, unknown fields, nulls, blank/whitespace-padded identifiers, identifiers
longer than 256 characters and more than 500 entries fail with 422. Malformed
JSON fails with 400. Duplicate identifiers are collapsed in first-occurrence
order. The first supplied eligible user becomes `tasks.assignee_user_id`.

The service requires task edit and project read permissions and scopes the task
and its active project to the current workspace. Every supplied user must be an
active member of that workspace, neither suspended nor deleted. The database
checks eligibility again after the JavaScript preflight. Unavailable tasks and
projects return a non-disclosing 404; invalid references return 422.

Migration `0043_atomic_task_assignees.sql` installs
`clientflow_replace_task_assignees(text,text,text,text[])`. One invocation is one
atomic SQL statement through the existing Neon HTTP adapter. It locks the task
before reading its assignments, locks the active parent project for sharing,
locks eligible membership and user rows in stable order, then replaces the set,
updates the primary field/timestamp and writes the task audit entry. Any failure,
including an assignment, task or audit constraint failure, rolls all changes
back. Empty replacements follow the same path. No callback transaction or new
connection pool is required.

Concurrent replacements serialize on the task row. The last replacement in
database lock order wins as a complete set; HTTP arrival/completion order is not
the ordering contract. Each audit entry describes the immediately preceding
committed set and its own new set. Older clients can still overwrite newer edits:
there is no optimistic version token or HTTP conflict response in this policy.
Revocation after commit does not automatically remove an existing assignment.
Repeated successful requests may produce repeated audit entries; this endpoint
does not promise retry deduplication.

The function uses invoker rights, ordinary table privileges and explicit schema
references. It is an integrity operation behind application authorization, not
an authorization boundary for arbitrary SQL users. Other assignment writers
and the complete single-/multi-assignee consistency policy are described in
[the CF-037 assignment model](TASK_ASSIGNMENT_MODEL.md). Migration 0044 extends
this function to return the exact additions for notification fan-out and applies
the invariant to creation and ordinary edits as well.

Apply the migration with `npm run db:migrate` before deploying the service.
Drain old replacement writers during rollout: older batches do not acquire this
lock before deleting. This migration installs a function only; it does not
rewrite existing assignments, infer a primary user or repair historical rows.

The PostgreSQL suite in `tests/integration/task-assignees.test.ts` uses the real
Neon HTTP adapter and the exact migration in an isolated schema. It exercises
validation at both service and database boundaries, deduplication, clearing,
tenant/project scope, eligibility changes after preflight, rollback and
concurrent replacement audit chains. Identity context is a test dependency;
permission policy and HTTP validation are also covered by the task unit suite.
