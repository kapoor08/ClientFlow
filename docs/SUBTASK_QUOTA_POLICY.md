# Subtask creation and quota policy (CF-038)

Every successfully inserted task consumes one `tasks_created` unit for its
organization in the current UTC usage month. A parent task and each of its
subtasks count separately. This is a monthly creation allowance: completion,
editing, deletion and restoration do not refund or consume another creation
unit. Unlimited plans still record usage.

CF-031 already installed the shared `clientflow_tasks_quota` AFTER INSERT trigger
in migration 0039. It covers all task inserts, including subtasks, and serializes
admission with the organization's transaction-scoped quota lock. A subtask never
had an exemption in that SQL policy. CF-038 aligns the subtask service with the
main task service's read-only `enforceTaskCreationLimit` preflight and directly
tests their shared boundary. There is no additional JavaScript usage increment
and no new migration or counter repair.

The service authorizes task creation and access to the active parent/project
before checking quota. It validates the title, then performs the child insert
and the parent's `subtask.added` audit insert in one Neon HTTP batch. The existing
database trigger makes the final quota decision inside that transaction. A
failed child insert or parent-audit constraint failure cannot retain
a task or its charge. A failed audit rolls back the child and monthly charge
together. No unsupported callback transaction is used.

`POST /api/tasks/:id/subtasks` accepts only `{ "title": "Child task" }`. Titles
must be strings, nonempty after trimming, and at most the main task schema's
500-character bound. Unknown fields and invalid titles return 422; malformed
JSON returns 400. An unavailable parent returns a non-disclosing 404. Both a
preflight denial and a raced database quota denial use the existing structured
402 response with `featureKey: "tasks_created"`, limit/current values and billing
upgrade metadata.

The preflight improves early errors; it does not reserve capacity. Main tasks
and subtasks compete for the same final monthly unit even if all preflights
observe space. PostgreSQL records usage only with a committed insert, using the
current UTC month rather than the parent's stored creation date. Earlier usage
periods are not reset. Existing omissions in historical counters are not inferred
or reconciled by this change.

The endpoint has no request idempotency key. Two successful creates, including
unkeyed retries, consume two units. A lost response can leave an already
committed child; a transport error alone is not proof of rollback. This change
does not unify unrelated main-task notification/reference-number behavior,
change subtask hierarchy rules, or install additional database policy.

Verification lives in the existing quota integration suite and task permission
suite. Real PostgreSQL tests cover single charging, main/subtask competition,
exhausted preflight, transaction failure, deletion/completion, unavailable
parents, unlimited plans and UTC usage periods. The actual database quota
functions and transactions run in an isolated schema; identity context and
external services are test dependencies. API checks cover malformed input,
authorization, shared preflight calls and sanitized 402/404 responses.
