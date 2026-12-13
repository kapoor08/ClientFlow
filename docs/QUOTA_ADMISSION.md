# Atomic quota admission

Current transport update: CF-043 replaces browser provider signatures with bounded authenticated content endpoints and 15-minute project reservations. See [bounded uploads](BOUNDED_UPLOADS.md) for current limits, protocol and cutover requirements. Earlier implementation records below describe their original rollout.

CF-031 puts final quota admission in the same PostgreSQL transaction as each business write. JavaScript plan checks are advisory preparation and UI feedback; they never reserve or consume usage. Migration 0039 installs five SQL functions, seven admission triggers, durable project-upload intents and the unique link from an intent to its finalized file.

## Admission and charging

| Resource                  | Admission rule                                                                                            | Release or rollback                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Clients/projects          | Count records without `deleted_at`; check new inserts and reactivation/moves                              | Soft deletion frees active capacity; failed writes roll back                                                      |
| Team members              | Count active memberships; check insert and activation/move                                                | Deactivation frees capacity; invitation acceptance commits membership and accepted status together                |
| Tasks, including subtasks | Charge one `tasks_created` unit on an actual INSERT                                                       | Write/transaction failure rolls back both row and charge; editing/deleting does not refund monthly creation usage |
| Comments                  | Charge one `comments_created` unit on an actual INSERT                                                    | Same transaction and monthly creation semantics                                                                   |
| Project files             | Reserve project and monthly capacity before signing, then charge `files_uploaded` with metadata insertion | Cancel/expiry releases unconsumed capacity; finalization failure rolls back the charge and intent consumption     |

Triggers take a transaction-scoped advisory lock derived from the organization ID. Waiting writers read fresh state through VOLATILE PostgreSQL queries after acquiring it. Counts, monthly upserts and the domain mutation therefore share one commit/rollback boundary even through Neon's HTTP adapter. The lock is released automatically at transaction end, including a process/transaction failure. It is not a session-level lock or an interactive Drizzle transaction.

The database boundary covers web/v1 helpers, subtasks, restoration and direct backend inserts; it does not depend on every caller remembering a wrapper. AFTER INSERT charging avoids counting `ON CONFLICT DO NOTHING` rows that were not inserted. Bulk statement failures and later failures in a `db.batch` roll back earlier charges. Unlimited plans still meter monthly creations. Unlimited client/project/member admissions skip unnecessary count queries.

Limits mirror `config/plan-limits.ts`; the integration suite checks every plan/feature pair against the SQL policy. Changing those constants requires a reviewed migration to the SQL policy and the parity check. Unknown plan codes fall back to free, matching application behavior. Authorization remains a separate caller responsibility. These are consistency guards for normal application SQL, not protection against a privileged database administrator disabling triggers.

Quota decisions use the current committed plan observed during admission. A downgrade does not delete existing over-cap resources or reset usage. Historical lost/omitted increments are not guessed or reconstructed. Current stored counters remain authoritative for monthly usage. Prior omissions, imports and any manual counter repairs require their own reconciliation.

## Idempotency and errors

CF-038 aligns the subtask service with the main task's read-only preflight and
commits child creation with its parent audit in one batch. Both share the
existing database admission trigger; see [subtask quota policy](SUBTASK_QUOTA_POLICY.md)
for charging, validation and retry semantics. No additional migration is required.

The explicit PostgreSQL `P0001` / `CF031_QUOTA_EXCEEDED` exception carries validated quota metadata. API errors map it to the existing structured HTTP 402 response. Arbitrary transport errors and similar message strings are not treated as proof of rollback.

For keyed v1 writes, the entity, trigger charge and cached response are in the same CF-025 batch. A known quota exception proves that batch rolled back, so its claim can be released and the same key retried after capacity is available. An ambiguous acknowledgement still retains the conservative lease/replay policy. A committed response replay does not execute the INSERT or charge again. Audit/webhook delivery remains best effort outside this transaction.

Unkeyed retries can still create a second actual resource; atomic quota admission is not universal operation deduplication. A post-commit external effect failure cannot roll back an already committed record. Invitation batch failures return a safe retry message instead of putting database diagnostics in the invitation redirect URL.

## Project upload protocol

1. POST `/api/files/sign` with `projectId`, `fileName` and nullable `mimeType`. A committed upload intent reserves both project-file and current monthly capacity before credentials are returned. GET returns 405. The separate branding POST accepts only `org-logos`.
2. Upload to the returned Cloudinary resource endpoint using the exact signed full `public_id`, timestamp and `overwrite=false`. Raw IDs retain a safe extension. The project key is generated by the server; callers cannot choose arbitrary cleanup keys. No separate folder parameter is sent by the project uploader.
3. POST `/api/files` with `uploadIntentId` and the existing file fields. The server binds intent, actor, organization, project and key, verifies provider metadata and uses its URL/byte count/resource category. Client-reported URL/size/type do not establish that metadata. The database rechecks the live intent and active project, consumes it, charges usage and inserts metadata together.
4. Repeated finalization returns the already stored file ID. On failure, the client awaits finalization before requesting POST `/api/files/uploads/<id>/cancel`. Cancellation only changes a matching pending intent. A lost successful response cannot cancel/delete the committed asset.

Intents reserve capacity for 65 minutes. Pending intents, including those crossing a UTC month boundary, reserve capacity against the current month until finalized, canceled or expired; only finalization actually increments its UTC monthly counter. [Cloudinary documents a one-hour signature lifetime](https://cloudinary.com/documentation/upload_images). The reservation allows a small completion margin. Resource-type selection and raw-extension handling follow the [upload parameter contract](https://cloudinary.com/documentation/upload_parameters).

Canceled/expired intents enter durable cleanup. A bounded worker claims at most ten due records, deletes only their exact generated key across image/video/raw, and retries provider failures. Cleanup keeps retrying through the 24-hour grace window after intent expiry to cover late uploads. Successful cleanup after that window marks the intent cleaned. A crashed worker can be retried after its five-minute claim delay. Committed intents are excluded from cleanup.

Intent scope identifiers deliberately survive parent deletion so abandoned cleanup work is not erased by cascading foreign keys. Reservation admission verifies the project/organization scope, and finalization binds the actor and storage key. Capacity error counts describe the admission snapshot and can include proposed rows that roll back; refresh cap status for persisted counts.

Provider deletion is external and compensating, not part of the PostgreSQL transaction. This does not certify provider processing beyond that grace window, historical orphan assets, branding/task-attachment workflows or deletion of already committed files through other lifecycle flows. Intent records retain scope identifiers and keys; they have no automatic purge here and need the application's operational retention policy.

## Deployment and operations

Migration 0039 was applied with `npm.cmd run db:migrate` on 2026-11-25. Read-only postflight confirmed all seven quota triggers, the intent table, no pending migrations and no leftover test schemas. Fingerprints of clients, projects, tasks, comments, files, memberships, invitations and usage counters were unchanged. Existing legacy files may retain NULL intent links; new file inserts require valid intents.

Drain old writers for rollout. Old code that separately increments usage would double-charge once the triggers are installed. Deploy the new API and uploader together because the project signing protocol changes from GET to reservation POST. Do not roll only the app back to the old write/signing path while the new triggers remain active. This repository change does not perform a deployment or stop external workers.

The registered Inngest `project-upload-cleanup` job runs every five minutes. Without Inngest, schedule authenticated GET/POST `/api/cron/upload-cleanup` with `Authorization: Bearer <CRON_SECRET>`. Hosted scheduling is not configured by this change. Monitor old pending intents, cleanup age and `last_error`; HTTP job success can include persisted provider failures queued for another attempt. Inspect exact intent IDs and provider evidence before manual repair. Do not reset a committed intent to pending or delete an arbitrary storage prefix.

## Verification

The complete transaction run passed **141 PostgreSQL integration tests across five files**, including all 26 quota cases. The final quota suite separately passed after full-key binding and deleted-project guards were finalized. A focused invitation test also passed after sanitizing its rollback error. Cases include concurrent last-slot admission, membership activation, tasks/comments, rollback, ignored/bulk inserts, unlimited plans, keyed quota retry and lost acknowledgement, invitation rollback, reservations, finalization replay, scope ownership, raw identifiers, expiration and cleanup failure/retry.

The broad backend/non-TSX run passed **2,340 tests across 61 files**. Ten parser tests validate strict rollback classification; six jsdom hook/repository tests cover upload request fields, cancellation and finalization errors. The first broad run found two obsolete assertions for the removed usage-recording flag; they were updated without weakening tenant checks and the full rerun passed. Application/integration typechecks, changed-file lint, formatting and whitespace checks passed.

Database responses and transactions are real in the integration suite; identity and Cloudinary calls are test dependencies. No live upload, actual provider deletion, deployed browser workflow or email was performed. See `DATABASE_TRANSACTIONS.md` for isolated-schema test setup.
