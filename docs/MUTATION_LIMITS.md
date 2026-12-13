# Task mutation limits (CF-050)

Implemented 2026-11-30. Deploy the task route handlers, schemas and services together. No database migration, new dependency or historical data rewrite is required.

## Limits

| Input or work                                                         |                                      Maximum | Enforcement                                                                                                  |
| --------------------------------------------------------------------- | -------------------------------------------: | ------------------------------------------------------------------------------------------------------------ |
| Task/task-column JSON request body, including public v1 task creation |                      1,048,576 bytes (1 MiB) | Streamed byte counting before JSON parsing; excess returns 413.                                              |
| Comment HTML                                                          |                  65,536 UTF-8 bytes (64 KiB) | Checked before sanitization and again on the sanitized output. Markup and whitespace count.                  |
| Distinct comment mention IDs                                          |                                           50 | Counted from sanitized `data-id` attributes before task lookup, quota checks or writes.                      |
| Task tags                                                             |                                   20 entries | Shared workspace form, public route and direct command validation.                                           |
| Each tag                                                              |                               64 UTF-8 bytes | Multibyte text counts by encoded bytes. Existing arbitrary/empty tag strings and duplicate semantics remain. |
| Task description                                                      |           5,000 JavaScript string code units | Existing workspace bound, now shared with public task creation and direct commands.                          |
| Assignment replacement                                                |                            500 submitted IDs | Existing bound retained; applies before deduplication and membership lookup.                                 |
| Task reorder                                                          | 1,000 IDs in each of the expected/new arrays | Existing bound retained; bounded unique permutations and the existing atomic SQL reorder contract.           |
| Column reorder                                                        |                               100 unique IDs | Validated in both route and service; one scoped lookup and at most one update statement.                     |
| Batch IDs and scalar task assignee IDs                                |                               256 characters | Nonempty strings without surrounding whitespace.                                                             |

`config/mutation-limits.ts` defines the shared sizes/counts. `schemas/task-mutations.ts`, `schemas/task-assignees.ts` and `schemas/task-reorder.ts` implement domain bounds. `taskInputBoundsSchema` validates relevant direct workspace/public task command fields without replacing their existing defaults or relationship checks. Count limits and the serialized body limit both apply; a maximum-count batch with unusually long/escaped IDs may exceed the byte budget.

## Transport and errors

All current `readJsonBody` calls beneath `/api/tasks` and `/api/task-columns` opt into the 1 MiB budget. This includes task creation/update, assignments, comments, reorders, moves, subtask creation and attachment metadata. Binary attachment/content endpoints retain their independent upload limits. Public `/api/v1/tasks:POST` uses the same bounded text reader, passing the original decoded JSON text to the existing idempotency wrapper after validation. Oversized bodies are rejected before an idempotency claim.

`readBoundedText` counts actual stream chunk bytes. An oversized declared `Content-Length` can reject early, but a missing, invalid or understated header cannot bypass actual-byte enforcement. On overflow, the reader cancels the body and releases its lock. The application accumulation buffer is bounded; UTF-8 is decoded after the bounded bytes are collected, preserving characters split across chunks. This does not replace hosting/proxy ingress limits, concurrency limits or read deadlines, and does not certify that the hosting runtime never buffers an incoming body before the handler.

Oversized request bodies return HTTP **413**, `{ error, code: "REQUEST_TOO_LARGE" }`, through the shared expected-error adapter without unexpected-error logging. A body within the transport limit can still violate a field/count bound and return **422**. Malformed JSON remains 400; invalid object envelopes remain 422. Oversized malformed JSON is rejected as 413 before decoding. Session/API-key authentication retains precedence over body reading.

Other callers of `readJsonBody` retain their existing behavior unless they explicitly provide a byte budget. This is a task mutation policy, not an application-wide HTTP limit rollout.

## Service and batch behavior

Comments validate raw input before calling the sanitizer; removing unsafe HTML cannot make an oversized input acceptable. Sanitized output is validated again because escaping and safe link attributes can expand it. An empty result is rejected. The distinct mention cap bounds submitted mention-recipient fan-out independently of comment byte size. Existing sanitizer nesting rules and outbox membership/eligibility checks remain. Updates use the same guards as creation. The existing editor displays returned mutation errors and retains failed comment input.

Task create/update and public task creation enforce the relevant title, description, tag and assignee bounds before relationship/quota checks or writes. Assignee validation also bounds a direct membership-validation call before constructing its SQL `IN` list. Existing duplicate-assignee normalization, primary ordering, empty replacement clears and recipient eligibility remain.

Task reorder retains the established 1,000-item SQL-backed contract. The expected/new set comparison now constructs one set rather than performing repeated linear membership scans. Column reorder no longer launches a query per submitted ID with `Promise.all`; a bounded parameterized `CASE` update writes owned columns in one statement. Empty batches remain no-ops, foreign/missing IDs retain the previous ignored-ID behavior, and tenant predicates remain in the write. This does not add stale-version detection or serialize competing column reorder requests.

## Verification and scope

Unit tests cover below/exact/over byte limits, multibyte text and chunk splits, deceptive/missing size headers, cancellation, stable 413/400/422 responses, authentication ordering, rejection before services/idempotency, existing task permissions, sanitizer expansion, mention limits and array edges. PostgreSQL cases run real handlers, services and SQL in a disposable schema, exercising valid boundary persistence, unchanged rows/timestamps/outbox/usage after rejection, public command guards, a 100-column reorder and foreign-column isolation. Identity and provider/delivery boundaries are fixtures; no external notification is sent.

Existing oversized comments/tags and large boards are not rewritten or recertified. Legacy comment reads still sanitize their stored HTML; read pagination, full-history rendering, database constraints and privileged SQL bypasses remain separate concerns. Work already accumulated in historical assignments or outbox records is not repaired by these new request bounds. Other application domains retain their own mutation contracts and limits.
