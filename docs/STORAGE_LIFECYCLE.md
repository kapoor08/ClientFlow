# Project storage lifecycle (CF-044)

Project files use a durable upload receipt to coordinate PostgreSQL with Cloudinary. These systems cannot share a transaction. The application commits its intent first and repeats exact-key provider operations until acknowledged.

## File authorization (CF-100)

`server/files/access.ts` resolves effective role and member permissions for every
file operation. Workspace reads require file and project visibility. Upload
reservation, content transport and finalization require `canCreate`; deletion
requires `canDelete`. Hidden modules and null/unknown roles fail closed. The
legacy `canWrite` field means upload permission only; table/grid delete controls
consume the separate delete capability.

Clients need effective `portal-files` visibility and remain read-only even if
an override contains write flags. Internal list, count, search and project-file
queries bind to the selected tenant, a non-deleted project and the client's
unique verified live contact-email link. Missing/deleted/ambiguous links return
no files. Client and project names are withheld when their corresponding
modules are hidden; related joins also bind tenant IDs and exclude deleted rows.
The existing portal helpers retain their independent portal visibility checks.

Every file read excludes archived/foreign projects. Upload reservation and
finalization verify the active tenant project before provider work; database
quota triggers retain their atomic project/receipt checks. Deletion verifies
the active project both before receipt validation and in the final guarded SQL.
The provider ownership/cleanup protocol below is unchanged. No application
migration is required.

Regression tests cover independent create/delete grants, hidden modules,
unknown roles, two clients in one tenant, foreign/archived project IDs, search
totals and hidden related labels. Denied actions must not reach provider calls.
The authorization helper has its own critical coverage budget. Use the
[focused-then-complete local workflow](../CONTRIBUTING.md#faster-local-feedback-cf-099)
against a stable NTFS/Linux checkout, retaining the measured command results.

## State transitions

| Receipt state | Meaning                                                                               | Recovery                                                     |
| ------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `pending`     | Capacity reserved; bytes may already exist at the provider                            | Finalize while unexpired, cancel, or expire into cleanup     |
| `committed`   | Metadata, quota admission, audit and notification delivery intents committed together | Never eligible for cleanup while metadata exists             |
| `cleanup`     | Canceled/expired upload without committed metadata                                    | Retry deletion across the three provider resource namespaces |
| `deleting`    | File metadata removed; a bound provider deletion is durable                           | Retry deletion in the verified resource namespace            |
| `cleaned`     | Provider acknowledged deletion after the late-upload grace window                     | Retain the receipt; no further provider calls                |

The existing [bounded upload protocol](BOUNDED_UPLOADS.md) creates the receipt before accepting bytes. If upload succeeds but the content marker or metadata write fails, expiration/cancellation still gives the worker the exact asset identity. Retrying finalization after a successful but lost response returns the existing file. Cancellation never changes a committed receipt.

## Deletion and cascades

The file deletion service verifies tenant/project/uploader/key/resource ownership and then commits the metadata DELETE with the actor context. Migration `0050_durable_file_deletion.sql` adds a database trigger that changes the matching committed receipt to `deleting` and captures `file.deleted` audit through the domain-event function **in the same transaction**. Failure in any of those writes rolls the deletion back. No provider call occurs in the request.

The trigger also runs for hard project/client/organization cascades. Receipts have no parent foreign key and survive cascades. Organization removal can remove its audit/event history; the storage cleanup receipt still survives. Soft archiving does not delete assets. Unbound legacy rows are never assigned guessed ownership: normal deletion refuses them, and a cascade cannot create a trusted deletion target from them.

A successful HTTP deletion means the file is removed from application listings and physical deletion is queued. Previously shared public provider URLs can continue working until cleanup and CDN invalidation take effect. This change does not implement private delivery or immediate revocation.

## Worker and recovery

The existing Inngest `project-upload-cleanup` job and authenticated `/api/cron/upload-cleanup` fallback call the same worker. Keep at least one configured scheduler running. Each invocation claims up to 10 due receipts (explicit limit capped at 50), using row locks with `SKIP LOCKED`, a random claim token and a five-minute lease. Provider requests use a 30-second timeout, with at most five receipts processed concurrently. The worker stops starting groups after 150 seconds to stay within the cron's 300-second runtime budget; unstarted claims recover when their lease expires. Completion and retry updates compare the claim token, so a stale worker cannot acknowledge or overwrite a replacement claim.

The worker excludes any receipt whose intent or storage key is referenced by live project-file metadata. It independently checks the full organization/project/UUID key scope before contacting Cloudinary. Deleting receipts use their bound resource type and `type: upload`; abandoned receipts reclaim the same exact UUID key across image/video/raw namespaces to cover historical signed-resource substitution. No prefix enumeration or folder deletion occurs.

Both `ok` and `not found` acknowledgements are successful. A provider timeout/error preserves the receipt with a sanitized error and schedules another attempt in 30 minutes. If the worker crashes or database acknowledgement fails, the lease expires and the operation repeats safely. Success also schedules another pass every 30 minutes until 24 hours after reservation expiration, covering late uploads from old capabilities. Only a successful pass after that horizon marks the receipt `cleaned`. Attempts do not give up after a fixed retry count.

Monitor due receipt counts, oldest `cleanup_after`, and non-null `last_error` for `cleanup`/`deleting` rows. Repeated failures require checking provider configuration/availability and scheduler health; the operator need not edit business records to recover an ordinary transient failure. Batch capacity must be sized for the backlog, including repeated grace-window passes. This task does not configure hosted schedules or alert destinations.

## Migration and rollout

1. Quiesce old application instances and cleanup workers; older binaries still delete the provider asset first. Observe the signature retirement instructions in the bounded upload guide.
2. Apply migration 0050 using `npm run db:migrate`. It adds nullable `cleanup_token`, installs the retirement trigger and reconciles historical committed receipts that have a known resource type but no remaining metadata reference. It makes no provider calls and does not change existing file rows.
3. Deploy the matching application/worker code together and resume the scheduler. Reconciliation is idempotent. Existing pending/canceled upload cleanup continues through the same worker.
4. Verify deleted metadata disappears immediately, receipt state becomes `deleting`, and scheduled passes eventually clear provider errors and reach `cleaned` after the grace horizon. Do not revert to a provider-first binary as a rollback strategy.

Historical assets without a durable receipt, or legacy receipts without resource evidence, need the provider-backed review described in [project asset ownership](PROJECT_ASSET_OWNERSHIP.md). The migration cannot safely discover arbitrary historical orphans. Task attachments use the CF-104 protocol below; branding replacement and support uploads have separate contracts.

## Task attachment ownership (CF-104)

Task attachments have their own `task_attachment_upload_intents` table. Each reservation binds an actor, tenant, active task and project to one UUID provider key and resource namespace. It does not consume the project-file quota. Reservation and content requests are rate limited separately. The existing 4 MiB byte/type policy applies.

1. `POST /api/tasks/:task/attachments/sign` accepts only `{fileName,mimeType,sizeBytes}` and returns a 15-minute receipt ID, exact public ID/resource type and application content URL. The former GET contract is retired.
2. `POST /api/tasks/:task/attachments/content` requires `x-upload-intent`, `x-file-name` and the content type. Actor/tenant/task/expiry are checked before accepting bytes and again before provider work. Only the reserved key and resource namespace are used, with overwrite disabled. Verified canonical URL/MIME/size are attested on the pending receipt.
3. `POST /api/tasks/:task/attachments` accepts only `{uploadIntentId,fileName}`. The server looks up provider metadata, compares it to the content attestation and derives persisted metadata. Browser-supplied keys, URLs, MIME types, sizes and resource types are rejected. A retry of a committed receipt returns its attachment ID.
4. `POST /api/tasks/:task/attachments/uploads/:intent/cancel` retires only the actor's pending receipt. Browser cancellation uses an independent request; expiry recovers abandoned uploads if that request fails. Cancellation cannot retire a committed attachment.
5. Attachment DELETE verifies the committed receipt, then removes metadata. Migration 0056 atomically commits the receipt binding and task audit on insertion, and queues `deleting` plus the audit on deletion. Ownership fields cannot be changed afterward. Parent cascades preserve cleanup evidence; rollback preserves all prior state.

The shared cron/Inngest entry points call both project and task workers. Each has its own capped batch, five-minute claim lease, token-conditional acknowledgements, 30-second provider timeout, five-request concurrency and 150-second group-start deadline. Task cleanup excludes any attachment reference by receipt or key and destroys only the exact receipt-owned key in its bound `upload` namespace. Failed provider or acknowledgement operations recover through retry/lease expiry. Successful passes repeat until 24 hours after expiry before reaching `cleaned`. No prefix/folder deletion is used. Keep the scheduler running and monitor the task receipt backlog as well as project receipts.

Deploy migration 0056 and matching browser/server/worker code together after quiescing old attachment writers. Run migrations with `npm run db:migrate`; the task implementation does not imply application migration execution. Existing rows remain unbound, with nullable receipt/resource fields. The private proxy and ordinary deletion refuse them before contacting the provider. Listings retain historical metadata; already-shared public URLs are not revoked by this change. Cascades can remove legacy metadata without issuing provider deletion. Use the read-only `scripts/sql/task-attachment-ownership-review.sql` privately to inventory those rows; review against authoritative provider records or upload again. There is no automatic guessed backfill, orphan discovery or live-provider cleanup in the migration.

## Verification boundaries

PostgreSQL integration tests inject metadata/receipt/audit failures, provider errors and timeouts, failed acknowledgement writes, stale leases and concurrent claims. They verify project cascades, migration reconciliation, live-reference protection and expiration cleanup after an actual bounded upload followed by a failed metadata write. Provider operations are mocked; no live Cloudinary uploads or deletions are required by these checks.
