# Bounded authenticated uploads (CF-043)

CF-070 adds caller/component/identity cancellation, cancel controls and a two-minute browser workflow deadline. See [request cancellation](REQUEST_CANCELLATION.md) for signal propagation, cleanup and committed-write semantics. Existing byte limits and server upload protocols remain in force.

Lifecycle update: CF-044 makes project-file removal and its cleanup receipt atomic, with provider deletion retried by the worker. See [storage lifecycle](STORAGE_LIFECYCLE.md) for current deletion behavior, recovery and rollout.

Project, logo and task-attachment bytes now pass through authenticated Node.js route handlers before the server contacts Cloudinary. Browser-facing signing endpoints return application upload URLs, never provider signatures/API credentials. The server validates actual streamed bytes, allowed MIME/extension combinations and content signatures before forwarding one bounded buffer to the provider under a server-selected key. Client size/type hints improve early errors; they do not establish file safety.

## Limits and authorization

| Scope             | Inbound limit           | Authorization and capacity                                                                                                                |
| ----------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Project files     | 4 MiB (4,194,304 bytes) | File-write access, active tenant/member/user/project, an actor-bound pending reservation, project/monthly capacity reserved in PostgreSQL |
| Organization logo | 2 MiB (2,097,152 bytes) | Settings administrator; fixed `org-logos` scope and random server key                                                                     |
| Task attachments  | 4 MiB                   | Task-edit access to an active same-tenant task/project; random server key in that task's namespace                                        |

All three content handlers share the existing resilient rate-limit mechanism with a bucket of ten attempts/minute per organization/user. Production fails closed if the distributed limiter is unavailable; local fallback is development-only. Logo/task uploads retain their existing separate accounting: this change does not introduce project-file monthly charging for those scopes.

The project/task UI changes from 5 MiB to 4 MiB so raw request bodies fit the default [Vercel function payload limit](https://vercel.com/docs/errors/function_payload_too_large), without requiring its larger-body beta. Larger-file support requires a separate storage/hosting design. The body reader checks both declared Content-Length and actual streamed bytes, including chunked or falsely small declared lengths. Excess input is canceled; empty input and unsupported content are rejected before provider upload. Reading has a 30-second deadline; provider calls use a 30-second SDK timeout and the routes declare a 60-second maximum duration. A hosting interruption can still leave compensating cleanup work.

The shared policy in `config/upload-policy.ts` allows PNG/JPEG/GIF/WebP, PDF, plain UTF-8/CSV, ZIP/Office containers, common MP4/WebM video and selected audio formats. SVG, HTML, executables, unknown formats and mismatching extensions/MIME are rejected. Content checks recognize expected headers and text encoding; Office checks identify the expected ZIP container family. They are **not** full document parsing, archive expansion or malware scanning. Raw files retain conservative delivery MIME. Treat allowed documents/archives as untrusted downloads.

## Project protocol

1. POST `/api/files/sign` with project ID, filename, MIME (nullable) and optional declared byte count. The server validates metadata and commits quota reservation before responding. New browser callers include the byte count. Missing/foreign/unavailable projects and exceeded capacity fail before any provider capability is returned.
2. The response contains `uploadIntentId`, `publicId`, resource type, `uploadUrl`, `expiresAt` and `maxBytes`. It contains no Cloudinary signing credential. The reservation lasts 15 minutes according to the database clock. It is bound to the current actor/tenant and is usable only while pending.
3. POST raw file bytes to `/api/files/uploads/<intent>/content`, with Content-Type and percent-encoded `x-file-name`. The server rechecks live membership/user/project state and reservation scope, rate limits, reads a bounded body, validates content and rechecks access/expiry after receiving it. It uploads with the reserved public ID/resource and `overwrite=false`. Only a successful verified provider response permits a fenced pending-intent update to `content_verified_at`.
4. Finalize using the existing POST `/api/files` contract. A new pending intent must have `upload_protocol='bounded-v1'` and the server's content marker before provider metadata lookup and the atomic file/quota/audit/outbox commit. Legacy direct-upload credentials cannot satisfy this marker through the public API. Same-intent committed replay keeps the existing result.
5. On failure, browser cancellation releases a matching pending reservation. Expired/canceled uploads retain exact-key cleanup and its late-upload grace window. An in-flight upload accepted by the provider after cancellation can still require that cleanup. Committed intents are never canceled by an ambiguous browser response.

The `uploadToCloudinary` repository export retains its historical name for callers but now sends bytes only to the expected same-origin application URL. It rejects a different upload destination. Branding follows `/api/files/branding-content`; attachment transport follows `/api/tasks/<task>/attachments/content`. Each request independently authenticates and rechecks its server-owned scope. Descriptors for branding/tasks are not bearer tokens; knowing their URLs does not grant upload permission.

## Migration and rollout

Apply migration `0049_bounded_upload_content.sql` using `npm run db:migrate` (`npm.cmd run db:migrate` on Windows). It adds nullable protocol/content-verification fields to upload intents, with no guessed evidence/backfill. It also corrects the existing comment capture lock from `FOR UPDATE` to `FOR NO KEY UPDATE`: concurrent comment foreign-key checks hold KEY SHARE before quota admission, so the stronger lock could deadlock with waiting quota writers. The replacement still serializes comment capture and preserves audit/event behavior. Previously applied migrations are unchanged.

Deploy APIs, browser repositories, upload controls and workers together. Quiesce old signers and allow previously issued provider signatures to expire, or rotate credentials through a reviewed provider rollout. [Cloudinary documents a one-hour signature lifetime and excludes resource type from the signed parameters](https://cloudinary.com/documentation/upload_images). Old logo/task folder signatures cannot be revoked by changing application code alone. New pending project intents use the bounded protocol; old pending intents must be canceled/expired and replaced. Existing committed files are not recertified or rewritten.

The existing cleanup scheduler remains required. Existing Upstash/Cloudinary configuration is reused; this change does not configure hosted schedules, enable a Vercel beta, rotate credentials or make live provider uploads. The default Cloudinary CDN and supported format assumptions follow the [provider API contract](https://cloudinary.com/documentation/image_upload_api_reference). [Upload presets do not provide per-preset file size limits](https://cloudinary.com/documentation/upload_presets), so a preset-only change would not enforce this byte policy.

## Verification and remaining boundaries

PostgreSQL tests execute actual routes/services, scoped reservations, byte handlers and migration against disposable schemas, with session/provider/rate-limit boundaries mocked. They cover quota-before-upload, unavailable projects, invalid metadata, unknown/small Content-Length, actual excess bytes, disguised content, missing content proof, successful upload/finalization, expired/canceled/legacy reservations, client-role denial, provider failure, throttling, logo administration and task scope. Unit tests cover stream cancellation/boundaries, type checks, same-origin browser transport and existing permission/session policies.

Task attachment finalization/deletion now uses the receipt-bound CF-104 contract in [storage lifecycle](STORAGE_LIFECYCLE.md#task-attachment-ownership-cf-104), including expiry/cancellation cleanup and durable deletion. Its reservation endpoint uses POST and content requires the returned `x-upload-intent`; deploy browser/server/worker updates together with migration 0056. Legacy attachment metadata remains unbound and needs review. Logo lifecycle recovery, private delivery and malware inspection remain separate concerns. No source change alone establishes provider/account/deployment health.

## CF-064: file selection feedback

CF-043 already introduced individual error rows for oversized/empty project files. CF-064 completes and regression-tests that feedback. The widget uses `PROJECT_UPLOAD_MAX_BYTES` (currently **4 MiB**, not the original audit's 5 MB) for both the inclusive byte boundary and the displayed limit.

Each rejected file has its own persistent alert containing its filename and reason. Oversized files display the allowed size; zero-byte files explain that empty files are unsupported. Valid members of a mixed selection/drop still upload, and an individual upload failure does not stop subsequent valid files. Uploading/completed rows expose their status to assistive technology. Errors can be dismissed through named, non-submit buttons.

The picker snapshots the selected files and clears its value before processing, so the same rejected or failed file can be selected again. Read-only viewers have no selection control, and the processor also checks upload permission. Successful rows retain their existing brief completion display; error rows remain until dismissed.

This feedback uses browser file metadata for immediate UX. Independent server byte/type/scope/quota validation remains authoritative and unchanged. No upload policy, dependency or migration is changed. `tests/unit/file-uploader-feedback.test.tsx` renders the real widget with controlled mutation/list hooks; it covers mixed picker/drop batches, exact/over-limit/empty boundaries, no upload for fully rejected batches, same-file reselection, failure continuation, named dismissal and read-only behavior. These component tests do not claim real provider uploads or persisted files.

CF-064 verification (2026-12-07): **62 tests across four files passed**, including nine real uploader component cases and existing content-policy, upload-lifecycle and asset-verification regressions. Application typecheck, changed-source ESLint, formatting and whitespace checks passed. Component mutation/list hooks are controlled fixtures; no real provider upload, persisted file, database change, migration, production build, deployment or dependency update was performed.

## CF-065: keyboard upload control

The drop area contains a full-width native button with `type="button"`, so Tab reaches the upload control and Enter/Space activate the file input without submitting an enclosing form. The control has a focus-visible ring/offset and does not suppress its native outline. Unique `useId` values connect its `aria-controls` to the named input and `aria-describedby` to the format/size guidance. The hidden input is a sibling of the button, with no clickable parent wrapper that could reopen the picker when its click bubbles.

The wrapper retains drag/drop handling and visual drag feedback. Existing CF-064 per-file alerts, live upload/completion statuses, named dismissal, picker reset and read-only gating are preserved. Upload policy and independent server validation are unchanged.

`tests/unit/file-uploader-keyboard.test.tsx` checks Tab/Enter/Space activation, non-submit form behavior, focus/description associations, multiple independent instances, non-recursive pointer activation, drag feedback/status transitions, cancellation and read-only views. The OS picker is modeled by dispatching its selected files after verifying the input activation call; focus-style assertions check the CSS contract, not rendered contrast. Real-browser and assistive-technology verification remain distinct from these DOM tests.

CF-065 verification (2026-12-07): **16 uploader tests across two files passed**, including seven new keyboard/association/drag/status cases and all nine CF-064 feedback regressions. Application typecheck, changed-source ESLint, formatting and whitespace checks passed. Tests render the actual widget with controlled data/mutation hooks and model the returned file selection after observing input activation. No OS file chooser, live browser/screen-reader/visual-contrast audit, provider upload, database change, migration, production build, deployment or dependency update was performed.

## CF-066: recoverable file-list queries

The project uploader distinguishes the file-list read states:

| Query state                                | Presentation                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Pending/loading without a completed result | Named loading status; this includes an initial request paused offline.                     |
| Successful empty result                    | “No files yet,” with the existing upload hint for upload-authorized viewers.               |
| Successful nonempty result                 | File cards.                                                                                |
| Initial query or background-refetch error  | Generic alert and “Retry file list” action; neither empty text nor cached cards are shown. |

The retry is a native non-submit button and invokes the current project query's `refetch` with duplicate in-flight refetch cancellation/restart disabled and query errors returned as results rather than rejected promises. While a cached-data retry is fetching, the error panel remains and its button is disabled/labeled as retrying. A no-data retry returns to the loading state; success then renders the recovered list or a confirmed empty state. Repeated failures remain recoverable. Existing production query retry/reconnect defaults are unchanged.

Raw transport, authentication and provider diagnostics are not displayed. Cached metadata may remain inside the existing scoped query client, but the widget suppresses those cards on any read error, including permission revocation. This is a presentation policy, not a remote cache-erasure or authorization guarantee. Server access checks still decide every read/download. Upload/rejection progress remains separate from list-query recovery; retry never invokes upload, save or delete operations.

`tests/unit/file-uploader-query.test.tsx` exercises the real `useProjectFiles` hook and TanStack state transitions against controlled repository responses. Cases cover loading/empty, network/401/403/500 errors, successful/empty/repeated retries, cached permission failure, disabled duplicate retry, project changes and offline pause/resumption. File-card presentation is a fixture; these tests do not certify real authorization changes or provider availability. No migration is required.

CF-066 verification (2026-12-07): **27 uploader tests across three files passed**, including 11 new query-state cases and all 16 CF-064/065 feedback/keyboard regressions. Application typecheck, changed-source ESLint, formatting and whitespace checks passed. Query-state tests use the real project-file hook/TanStack client with controlled repository responses and file-card presentation; automatic retries are disabled only in the test client to observe manual recovery. No real permission change, live backend/provider upload, database change, migration, production build, deployment or dependency update was performed.
