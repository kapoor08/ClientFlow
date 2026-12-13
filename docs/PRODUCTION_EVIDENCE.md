# Feature and production evidence (CF-096)

Documentation reconciled **2026-12-13** against repository files and the dated follow-through records below; the original source assessment was **2026-12-08**. This is a dated repository assessment, not an uptime
check, compliance certification, release approval or readiness percentage. The
[issue register](../CLIENTFLOW_PRODUCTION_ISSUES.md) records individual fixes and
their evidence. A past passing check is not a result for a later source revision
or a different environment.

This assessment covers the working tree under remediation, including uncommitted
changes. It is not evidence for an immutable released revision.

## Supported source capabilities and boundaries

"Implemented" below means that the repository contains the named runtime path.
Tests may use synthetic identities, mocked providers or disposable PostgreSQL;
their scope must remain attached to the result. No row asserts a live provider
flow or deployment was exercised for this documentation task.

| Area                                                                                                        | Implemented source and checks                                                                                                                                                   | Limits and missing release evidence                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Work management                                                                                             | Database-backed `server/clients.ts`, `server/projects.ts`, `server/tasks.ts`, task detail/assignment/time services; unit and opt-in database suites                             | These are no longer the mock-only modules described by the March draft. Supported operations still require server permissions, tenant scope and quota admission; a source inventory is not an end-to-end pass.                                                                                  |
| Authentication and tenant access                                                                            | Better Auth, session/account lifecycle, OIDC, desktop exchange, scoped API keys; `tests/unit/auth-generation.test.ts`, SSO/sign-in suites and isolated critical browser harness | OIDC is supported; SAML is not. Production OAuth/IdP configuration, recovery delivery and packaged desktop return flows need environment-specific checks. RLS remains disabled.                                                                                                                 |
| Billing and invoices                                                                                        | `server/billing/`, Stripe adapter, webhook receipts/resource leases, invoice lifecycle/tax/numbering; billing execution and transaction tests                                   | Billing exists in the shared monolith. No live charge/refund, provider reconciliation or completed independent service extraction is established. Ordering/receipt guards do not promise exactly-once provider effects.                                                                         |
| Files and storage                                                                                           | Bounded upload/content routes, ownership verification, durable cleanup receipts; upload/storage tests                                                                           | Cloudinary credentials, callbacks, cleanup cadence and provider retention need operating evidence. User/profile erasure intentionally retains shared business records under documented policy.                                                                                                  |
| Delivery and realtime                                                                                       | Domain outbox, billing retries, email providers, optional Inngest and SSE/foreground polling                                                                                    | Persisted intent is distinct from delivered email/webhook/push. Schedulers, recipients and provider retry behavior require activation and delivery checks. Browser suspension/network loss can delay updates.                                                                                   |
| [API/UI architecture and client DTO pilot](SYSTEM_ARCHITECTURE.md#client-transport-pilot-cf-097-2026-12-08) | App Router pages/actions, browser repositories/hooks and `/api/v1`; CF-097 client contracts, explicit mappers and scoped import checks                                          | `core/` is framework-dependent infrastructure. Actions are UI adapters; HTTP clients/webhooks remain APIs. Client-note DTOs and page adapters were completed on 2026-12-13; other modules retain type-boundary debt. Version prefixes describe compatibility contracts, not feature categories. |
| Desktop                                                                                                     | Electron navigation/IPC/handoff controls, architecture-specific artifacts, signed-candidate tooling                                                                             | CF-078 actual x64/arm64 DMG image/architecture and downloaded-hash verification passed on 2026-12-11. CF-079 signed candidates, notarization, lifecycle and public release verification remain pending.                                                                                         |
| Security and dependencies                                                                                   | Server permission/tenant controls, enforcing CSP configuration, Redis admission policy, immutable action pins and blocking dependency gate                                      | CF-090/095 audit rechecked 2026-12-11: one high and ten moderate affected packages, with the high finding blocked; the required-check guard is hardened in source, awaiting hosted verification. A configured policy is not a clean audit or a comprehensive security assessment.               |
| Browser quality and accessibility                                                                           | Blocking mobile/desktop quality workflow, measured budgets, isolated E2E and production-CSP harnesses                                                                           | CF-092 actual production quality collection and manual accessibility evidence remain pending. Synthetic negative proofs verify the checker, not real application scores or universal accessibility.                                                                                             |
| Operations and recovery                                                                                     | Fourteen authenticated cron routes, three reviewed Inngest alternatives, readiness checks; CF-093 current native local cron/dump/restore passed (2026-12-11)                    | CF-093 hosted scheduler/backup/release state and recovery from actual provider archives remain pending. Local fixture recovery is not hosted recovery evidence.                                                                                                                                 |
| Outage communication                                                                                        | App-hosted status/incidents, separate opt-in GitHub monitor and static emergency page                                                                                           | CF-094 probe hardened and local process drill reverified 2026-12-11; independent publication, monitor activation, real database outage and live alert delivery remain unverified. GitHub-hosted probes/pages retain a shared-vendor risk.                                                       |
| Auth schema tooling                                                                                         | Runtime/CLI pinned at 1.7.25, isolated generation and reviewed baseline gate; CF-095 hosted Linux clean-install/generation verified 2026-12-11                                  | Hosted auth run 48776743055 and its downloaded source-bound report passed. This is tooling reproduction, not a full app build, production sign-in, clean dependency audit or permission to replace custom auth fields/apply migrations.                                                         |
| AI extensions                                                                                               | No multi-agent orchestration/MCP runtime is established by this review                                                                                                          | Future design must preserve tenant identity, tool permissions, bounded execution, credentials, cost controls and durable side-effect boundaries. This is planned scope, not an implemented feature.                                                                                             |

## CF-099 invoice confidentiality and faster local tests (2026-12-09)

The shared invoice-read policy now applies to counts/search, detail, PDF contacts
and portal invoice lists. Owner/admin access stays tenant-bound; clients require
portal visibility and a verified, unambiguous live client link. The real database
suite exercises two clients in one tenant and a foreign tenant. HTTP regressions
verify denied reads do not query invoice data or invoke PDF rendering. See
[the database policy and test workflow](DATABASE_TRANSACTIONS.md#local-verification-and-invoice-reads-cf-099-2026-12-09).

A complete `npm run test:all:local` execution passed in **14m 13s**
on the owned NTFS snapshot with the same locked dependencies:

| Stage                     | Actual result                                                                | Elapsed |
| ------------------------- | ---------------------------------------------------------------------------- | ------- |
| Full unit coverage        | 4071/4071, 157 files, no skips; six critical budgets passed                  | 4m 40s  |
| Real application database | 37 passed, including client/contact isolation and same-backend session reset | 0m 37s  |
| PostgreSQL transactions   | 602 passed, four Redis-only cases skipped                                    | 8m 57s  |

The prior recorded two-worker transaction run took 19m32s; this is a local
comparison, not a CI SLA or a measurement of four hours of continuous tests.
The earlier multi-hour work included installs, build/debug iterations and
interrupted/repeated commands. Focused invoice/portal/gateway tests passed 148
cases in 5s; the dependency-aware edit-time run passed 212 in 52s.
The final app/test compilers, lint and production build passed separately.
Existing middleware/Edge/cache warnings and the dependency-audit blocker remain.

Speed changes reuse a stable installation, pool only local fixture connections
with `DISCARD ALL` before reply/reuse, atomically clone the original fixture
table/key DDL, and use two workers only for independent transaction schemas.
The shared-queue application suite remains serialized. No assertions, constraints,
critical coverage floors or production transports were removed. Per-stage
commands, durations, hashes and full reports are retained in ignored
`test-results/cf099`. Failed setup/cleanup and interrupted attempts do not count
as passes. A background run also failed Git ownership checks after switching
Windows accounts; the runner now grants Git access only to its exact checkout
in the child environment, without modifying global Git configuration. The final
complete run includes those checks. Later final edits were documentation-only.

Browser, native desktop, live Redis/provider, hosted CI and security-audit
verification remain separate. No production migration or dependency graph change
was made.

## CF-100 effective file permissions and measured local tests (2026-12-09)

File authorization now uses effective role/member permissions for visibility,
upload creation and deletion. Null/unknown roles fail closed, clients remain
read-only, and internal client reads require a unique verified live contact link
in the selected tenant. Counts, searches and rows share an active-project scope.
Related labels respect module visibility; deletion controls use the delete
capability independently of upload permission. Receipt ownership, quota checks
and durable cleanup remain intact. See [file authorization](STORAGE_LIFECYCLE.md#file-authorization-cf-100).

Validation used the owned NTFS snapshot and unchanged locked dependencies.
Application/test TypeScript, lint (zero errors; 49 reviewed warnings), the
production build and the related graph (88 tests in 29s) passed.
The final unit and database results are recorded separately:

| Stage                      | Actual result                                                                                                    | Command time |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------ |
| Full unit coverage         | 4,092 passed; one ESLint-policy configuration-loading test exceeded its unchanged 60s limit; 158 files, no skips | 13m 22s      |
| Targeted lint-policy retry | All eight original tests passed in isolation; no timeout or assertion changes                                    | 0m 15s       |
| Real application database  | 45 passed, including eight file-authorization cases against migrated PostgreSQL                                  | 1m 21s       |
| PostgreSQL transactions    | 602 passed; four Redis-only cases explicitly skipped                                                             | 10m 17s      |

All seven critical coverage floors passed in the full coverage report; the new
file authorization helper reached 100% lines, statements, functions and branches.
All 4,093 distinct unit cases were verified across the full attempt and targeted
retry, but **the complete command did not pass uninterrupted**. The aggregate
time of the four commands above was **25m 15s**, excluding separate
build/type/lint checks and earlier attempts; it is not a clean end-to-end timing
or a CI SLA. Earlier validation found two reservation-status regressions; using
the existing upload-intent error restored HTTP 409 and its error code without
changing the original transaction assertions. Failed attempts remain retained
and do not count as passes.

The [faster workflow](../CONTRIBUTING.md#faster-local-feedback-cf-099) reuses a
stable install, runs related tests during edits and preserves completed stage
reports when diagnosing failures. Bounded local database pooling retains session
reset; independent transaction schemas use two workers while the application
queue suite remains serialized. Long checks ran in persistent processes so
editor restarts would not discard them. No assertions, database constraints,
coverage floors or timeout limits were weakened. Per-command hashes, durations,
full logs and the timeout/retry reports are retained in ignored
`test-results/cf100`. Later changes were documentation-only.

Existing Edge/provider/cache build warnings and the dependency-audit blocker
remain. Browser, native desktop, live Redis/provider and hosted CI verification
are separate. No application migration, dependency reinstall or lockfile change
was made.

## CF-101 invoice list contract (2026-12-09)

The first-party session invoice list now returns `{ invoices, pagination }`.
It validates bounded page/size and supported search, status, client, sort/order
and ISO date filters; malformed or duplicate values return 422. The shared
transport mapper provides ISO dates and an explicit row projection to HTTP and
SSR, excluding detail-only notes/line items. Existing invoice read authorization
scopes counts and rows. Browser query keys include page/filter state and retain
request cancellation and document workspace binding. Invoice ordering uses an
ID tie-breaker. See [the contract and compatibility notes](PAGINATION_POLICY.md#invoice-session-api-contract-cf-101).

Tax snapshot types now live in shared contracts with compatible type-only
re-exports from the existing calculation library. Layer-boundary lint remains
enforced; calculation behavior is unchanged.

The existing NTFS snapshot and unchanged locked installation were reused.
The focused API/browser/invoice/pagination run passed 142 tests in 8s. The final
affected graph passed **136 tests in 18s**, including all 26 new
API/browser cases, invoice relationship/access cases and cancellation checks.
The complete real-client database suite passed **46 cases in 44s**.
Its new regression traversed 23 same-date invoices as pages of 10, 10 and 3,
verified empty-page metadata and filtered totals, and denied another client's
reads. This uses the actual service, query parser, transport mapper, Neon client
and migrated PostgreSQL; HTTP boundary tests use fixture identity/service calls.

Application/test TypeScript, lint (zero errors; 49 reviewed warnings) and the
production Webpack build passed for the recorded final source hash. Earlier
focused failures exposed an unrealistic timestamp-without-time-zone SQL mock
value and a duplicate local name introduced while strengthening the response
assertion; test TypeScript also found the old cancellation-call signature. These
fixtures/callers were corrected; the existing assertions remain in force and
the list response assertion now checks ISO dates and masked related data.
Per-stage commands, hashes, logs and durations are retained in ignored
`test-results/cf101`. Later changes were documentation-only.

Deploy the session route and first-party consumers together: the former array
response and hook result now require `.invoices` and `.pagination`. The public
API-key v1 offset contract is unchanged. No application migration, dependency
reinstall or lockfile change was made. Full unit coverage, transaction, browser,
native desktop, Redis and live-provider suites were not rerun for CF-101; prior
release limits, warnings and audit blockers remain. This scoped verification
does not replace those gates.

## CF-102 invoice client picker (2026-12-09)

The invoice creation dialog now searches and pages the existing authorized
client list in 20-row windows; the invoice page no longer preloads a fixed 200
options. Search debounces for 250ms and resets the page. The selected ID/name
remains available across pages, search changes, empty results and request errors.
Loading, permission denial, error and retry controls are explicit. Requests keep
the document workspace binding and abort signal, and use the normal client-list
cache prefix so client mutations invalidate results. Changing the client still
clears buyer tax identifiers; submit-time client checks remain authoritative.
See [the picker contract and limits](PAGINATION_POLICY.md#invoice-client-picker-cf-102).

The same NTFS snapshot and unchanged locked installation were reused. The initial
focused run passed 76 tests in 12s. The final affected graph passed **85 tests in
30s** across six files, covering the five new picker cases, existing
form validation, client transport, cache/scope and cancellation behavior. The
UI regression uses actual picker/dialog/query/repository/HTTP code with fixture
HTTP responses: it traverses 205 clients, preserves the chosen last client when
search changes and submits that ID. Other cases cover direct search, empty
results, previous/next paging, client-list invalidation, retry, 403, lazy loading
and cancellation on unmount. UI primitives unrelated to the picker are fixtures;
this is jsdom validation, not an executed browser suite.

The real-client database suite passed **47 tests in 45s**. Its new case
seeds 205 eligible clients plus deleted/foreign matches, proves the last client
is absent from the first 200 but reachable by page 11 or search, creates an
invoice bound to that client and rejects later deleted/foreign IDs. Client-role
list access remains denied. These checks use actual services, Neon transport
and migrated PostgreSQL; all original constraints remain installed.

Application/test TypeScript, lint (zero errors; unchanged 49 reviewed warnings)
and production Webpack build passed for the recorded source. Per-stage commands,
hashes, logs and durations are retained in ignored `test-results/cf102`. Later
edits were documentation-only. No application migration, dependency reinstall
or lockfile change was made. The client API's 10,000-offset window remains;
search narrows deeper matches and this task does not implement unlimited cursor
traversal or replace the other capped selectors. Full unit coverage, transaction,
browser, native desktop, Redis and live-provider suites were not rerun for
CF-102; existing release warnings, blockers and evidence limits remain.

## CF-103 project/client admission (2026-12-09)

Earlier creation/update preflight and migration 0051 already protected tenant
relationships. Migration 0055 now checks live-client eligibility at project
insertion, explicit relationship writes and restore. Its SHARE lock serializes
client archival: archive-first writes fail, writer-first archival remains allowed
with historical links retained, and rolled-back archival lets a waiting write
proceed. Archived historical records retain the existing composite tenant FK.
Restore adds client preflight; update/restore repeat project state predicates
and check affected IDs. The trigger's exact rollback signal maps to safe domain
conflicts without classifying unrelated failures. See [the invariant and rollout](DATABASE_TRANSACTIONS.md#projectclient-admission-cf-103).

Validation reused the owned NTFS snapshot and unchanged locked installation:

| Check                      | Actual result                                                 | Command time |
| -------------------------- | ------------------------------------------------------------- | ------------ |
| Final affected unit graph  | 1,643 passed across 18 files                                  | 59s          |
| Real-client database suite | 58 passed, including 11 new integrity/concurrency cases       | 54s          |
| Migration smoke            | 56 entries; fresh, upgrade and failed-upgrade recovery passed | 58s          |
| PostgreSQL transactions    | 602 passed; four Redis-only cases skipped                     | 611s         |

The initial focused run also passed 323 cases in 9s. App/test TypeScript, lint
(zero errors; unchanged 49 reviewed warnings) and production Webpack build passed
for the final recorded source. An initial TypeScript failure was limited to
union inference in the concurrency test and was corrected explicitly. An older
FK test now uses an archived historical row, bypassing only live-client admission
so it still proves the actual migrated FK returns 23503 with constraints enabled.
Active foreign/deleted links are tested against the new trigger separately.

Dedicated connections use the runner's sealed disposable target and loopback
WebSocket proxy. Tests wait for observed PostgreSQL blockers before committing
or rolling back, and assert unchanged project/outbox state on failed writes.
The production application's Neon HTTP transport and transaction boundaries are
unchanged. No assertions, tenant constraints, release checks or coverage budgets
were disabled. Logs, source hashes, migration hash and stage results remain in
ignored `test-results/cf103`. Later edits were documentation-only.

**At the original implementation check, migration 0055 was pending; it was subsequently applied in the migration update below.**
Only owned disposable targets were migrated, using `npm run db:migrate` through
the existing fixture runners. Apply the reviewed migration before treating the
new database admission guarantee as deployed. This trigger is outside the
repository's automated nullable-column expansion lane; its policy was not widened.
No dependency reinstall or lockfile change was made. Full unit coverage, browser,
native desktop and live-provider suites were not rerun; four Redis cases and
existing release warnings/blockers remain. This does not enable RLS or prevent
every possible client/project lifecycle race.

## CF-104 task attachment ownership (2026-12-09)

Task attachment writes now use actor/tenant/task-bound upload receipts. Content
transport uses the reserved UUID key and resource namespace, and attests the
provider-derived canonical URL/MIME/size. Finalization accepts only receipt ID
and display filename, rereads provider metadata and rejects substitutions.
Migration 0056 atomically binds an attachment and its audit to a committed
receipt; ownership fields become immutable. Deletion queues a durable exact-key
cleanup receipt in the same transaction. Parent cascades retain cleanup evidence.

| Check                              | Result                                                        | Elapsed |
| ---------------------------------- | ------------------------------------------------------------- | ------- |
| Affected unit graph                | 2,069 passed                                                  | 174s    |
| Actual migrated Neon HTTP services | 78 passed (78)                                                | 132s    |
| PostgreSQL transactions            | 609 passed; four Redis-only skips (UTC fixture)               | 695s    |
| Migration smoke                    | 57 entries; fresh, upgrade and failed-upgrade recovery passed | 114s    |

Application/test TypeScript, repository lint (zero errors; 49 reviewed warnings)
and the production Webpack build passed. Checks ran from the owned NTFS source
snapshot with the existing locked dependencies and disposable PostgreSQL17
databases. Migration runners use the canonical `npm run db:migrate` command on
sealed synthetic targets. The unit/API tests reject forged finalization fields
and provider mismatches; real-client database tests cover foreign tenant/task/actor
bindings, expiry, missing attestation, immutable metadata, rollback and cascades.
Seven lifecycle transaction cases additionally exercise actual bounded content,
retry idempotency, cancellation, deferred deletion, live-reference protection,
provider retry/grace completion and concurrent cleanup claims. Cloudinary is
mocked; no live provider uploads or deletion occurred. Migration upgrade fixtures
prove historical attachment rows remain unbound.

Initial checks caught and corrected a PostgreSQL regex repetition limit, SDK
option typing, outdated UI assertions, and database-fixture audit/status/role
teardown assumptions. No production constraint, assertion, coverage threshold or
release gate was disabled. Per-stage commands, source hashes, durations and logs
are retained in ignored `test-results/cf104`; the follow-up fixture changes and their separate check hashes are described below.

**At the original implementation check, migrations 0055/0056 were pending; they were subsequently applied in the migration update below.** Deploy matching browser,
server and cleanup workers together after applying reviewed migrations with
`npm run db:migrate`. Legacy destructive/private-proxy operations fail closed;
list metadata and previously shared public URLs are not recertified or revoked.
Use the private read-only ownership review SQL before any manual reconciliation.
The scheduler, provider configuration, legacy review and backlog monitoring are
required operational follow-through. Four Redis-only cases remain skipped; full
unit coverage, browser, native desktop and live-provider suites were not rerun.
Existing dependency/release blockers remain; this is scoped implementation
evidence, not a production release approval.

The restored fixture initially used Asia/Calcutta. All 78 real-client database
cases and all seven new attachment lifecycle cases passed there. The broader
transaction run exposed three failures in unchanged idempotency/history paths
and three historical-fixture incompatibilities. The initial result/log are
retained separately. CF-104 trigger installation is now explicit in the current
attachment lifecycle harness; deliberate pre-0056 relationship fixtures keep
their older migration baseline. The independent fully migrated database suite
always enforces all production guards. No trigger was disabled on a migrated
application database. The complete transaction suite was rerun with the fixture
role explicitly set to UTC, without weakening assertions or application code.
**CF-106 tracks the remaining session-timezone assumptions.** The UTC result
does not certify those paths under every timezone.

Only the two integration fixture files changed after the recorded build, unit,
application TypeScript, migrated-database and migration checks. Per-file hashes
prove those runtime/unit sources stayed identical. Final transaction, test
TypeScript and lint checks cover the fixture changes; every stage retains its
own source hash. Dependency restoration reinstalled the same 1,600 locked
packages in a new NTFS snapshot after the prior temporary directory disappeared;
the lockfile did not change. Later edits were documentation-only.

## Application migration update: CF-103 and CF-104 (2026-12-09)

At the user's request, `npm run db:migrate` applied migrations 0055 and 0056
to the configured application database. Preflight matched the latest applied
0054 hash/timestamp and confirmed these were the only pending journal entries.
Four additional older migration receipts were retained; no history was rewritten.
Postflight verified both new hashes, all four task ownership functions, the two
attachment binding columns, an empty new receipt table and no remaining pending
entries. Counts and whole-row fingerprints for projects, tasks, clients, invoices,
project files and task attachments matched preflight, excluding only the two newly
added attachment columns. Legacy metadata was not assigned invented ownership.
No live provider upload/deletion or application deployment was performed.
Private evidence is retained under `test-results/cf105/migration-*.json`.

## CF-105 bounded billing invoice history (2026-12-09)

The billing service now uses a finite server-side Stripe cursor window rather
than scanning all customer history before slicing. The binding read uses a
101-row sentinel and processes at most 100 mappings. A request shares at most
five provider calls/500 observations across customers, with a ten-second read
budget, per-call timeout capped at 2.5 seconds/remaining time and SDK retries
disabled. Empty/repeated cursors stop traversal. Customer/subscription pairs,
status and date filters are verified again on returned rows. Future-only and
subsecond-empty ranges return without an invalid provider call.

Numeric pages and counts refer to available matches. The additive invoiceHistory
contract distinguishes complete provider results, bounded/partial results and
stored-record fallback. UI copy labels those states and never treats an incomplete
empty window as proof of no invoices. Filters are forwarded by the session API,
validated at API/service boundaries and safely normalized for SSR. Responses are
private/no-store. Provider history outside the window needs narrower filters;
all filters remain subject to the budgets. This is not a full export, immutable
cross-request snapshot or external continuation-cursor API.

| Check                          | Final result                      | Elapsed |
| ------------------------------ | --------------------------------- | ------- |
| Related unit/API/UI graph      | 46 passed (46)                    | 21s     |
| Scoped PostgreSQL transactions | 11 passed (11)                    | 42s     |
| Application TypeScript         | Passed                            | 18s     |
| Test TypeScript                | Passed                            | 53s     |
| Repository lint                | Zero errors; 49 reviewed warnings | 59s     |
| Production Webpack build       | Passed                            | 227s    |

The scoped PostgreSQL run migrates a fresh owned database, runs four new billing
service cases and seven existing usage/timezone cases through real Neon HTTP
queries/transactions, then drops the database. Provider calls and identity are
fixtures. Tests cover cross-tenant mappings, stored fallback isolation, missing
and truncated bindings, enormous histories, shared budgets, stalled cursors,
provider failures, SDK retry/timeout options, stable deduplication, filters and
honest UI labels. No production runner admission policy, assertion or release
gate was weakened. The first focused attempt corrected array parameterization
and a test page outside the existing numeric cap. An obsolete preliminary build
was explicitly invalidated after the final date-range fix; only the completed
final-source build is reported above.

All final checks share the captured NTFS source hash. Matching runtime/test files,
lock hash, exact commands, durations and full logs are retained privately under
ignored test-results/cf105. Later edits were documentation-only. The existing
locked install was reused, without changing dependencies or adding a migration.
The prior application migration request was completed separately as recorded
above; no live Stripe request, billing mutation or deployment was performed for
CF-105. Full unit coverage, full transaction/database gates, browser/native and
live-provider checks were not rerun. Existing release blockers and CF-106 remain.

## Dated evidence ledger

These observations come from the issue register's recorded commands and limits;
they are not new executions performed by writing this page.

### CF-098 baseline environment (2026-12-08)

The working source was copied to an owned NTFS snapshot before installation;
the application workspace's dependencies were not reinstalled. The manifest
agreed with the v3 lockfile, including the pre-existing dependency updates.
Its unchanged lockfile SHA-256 was
`070f8c01f527364ca2cb4d55109072b8593f9c2d9572c7de821b7f2eb48ef4b6`.
Node 24.17.0/npm 12.2.3 installed 1,600 packages with
`npm ci --ignore-scripts --no-audit --no-fund`; lifecycle scripts, native Electron
installation and hosted clean-install execution were not verified by this step.

The production Webpack build passed TypeScript, compilation and page generation.
The default Turbopack attempt had rejected the existing Webpack configuration;
the first Webpack attempt had attempted a database read while prerendering the
status sitemap. The maintained build now explicitly selects Webpack and the
status sitemap is dynamic. Middleware migration, Edge dependency and Windows
cache warnings remain. A passing bundle does not establish live Redis/provider
interoperability, browser quality or a successful FAT32 build.

PostgreSQL 17.12 ran only on owned loopback data. Its portable Windows archive
was downloaded from [EDB's PostgreSQL binaries](https://www.enterprisedb.com/download-postgresql-binaries)
and checked against the vendor's
[17.12-3 SHA-256](https://get.enterprisedb.com/postgresql/postgresql-17.12-3-windows-x64-binaries.zip.sha256):
`6ae2465747d38647b156ad2465b16a3e463e88e4b22bd8e154333144c7b04ef4`.
The real-driver migration smoke passed fresh install, populated upgrade and
failure/retry recovery, each covering all 55 journal entries. No configured
application database or hosted provider was selected.

The native local dump/restore drill passed schema/data verification, corrupted
archive rejection and exclusion of a post-checkpoint write. This supersedes the
earlier CF-093 observation only for the local mechanism. Hosted backups,
scheduler activation, alert delivery and recovery from provider archives remain
unverified. Private logs/archives are not published evidence. Per-stage source
hashes and command exits are kept in ignored `test-results/verification`; a
working-tree hash is not a released commit. Build-time application source and
later test/tooling corrections are recorded separately. The initial whole-unit
commands failed (a stale CI-order assertion, then an unfinished tab navigation);
the initial transaction run timed out, and the next full attempt exposed obsolete
fixture domains and UTF-8 corruption in the test gateway. Those attempts remain
failures in the private ledger; the passing full reruns supersede them only for
their stated local scopes. Assertions, database constraints and coverage budgets
were retained. The gateway now joins bounded bytes before decoding UTF-8.
One later attempt was interrupted with the session; another was stopped after
a fixture edit incorrectly changed the selector for the inactive test member.
The selector was restored, and all 38 assignee cases executed successfully in
the final complete two-worker run. These attempts are not counted as passes.

| CF-098 check                                                   | Observed local result                                                                                                                    | Scope                                                                                                                                                                         |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application, desktop, complete test and transaction TypeScript | All four compiler gates passed                                                                                                           | Does not execute browser or provider flows                                                                                                                                    |
| Lint policy                                                    | 1,428 files; zero errors; 49 reviewed warnings; zero budget changes                                                                      | Existing warning debt remains registered                                                                                                                                      |
| Auth generator                                                 | Two 1.7.25 generations matched the reviewed baseline                                                                                     | No custom auth fields replaced or production migration applied                                                                                                                |
| Migration metadata                                             | `drizzle-kit check` passed                                                                                                               | Metadata validation is separate from execution                                                                                                                                |
| Real-client database suite                                     | 24 tests passed across three files                                                                                                       | Real application DB client/SQL; owned local PostgreSQL and loopback transport                                                                                                 |
| Native recovery drill                                          | 75 tables and 282 constraints verified; corruption rejected; post-checkpoint write absent                                                | Synthetic local fixture; `hostedBackupVerified: false`                                                                                                                        |
| Full unit run with V8 coverage                                 | 4061/4061 cases passed in 156 files; no skips; all five critical budgets passed                                                          | Critical per-file floors cover five selected modules, not repository-wide 90% coverage                                                                                        |
| PostgreSQL transaction run                                     | 602 passed, 4 Redis cases skipped (606 total); 25 files passed, 1 Redis file skipped (26 total); full suite with two workers exited zero | Owned cloned schemas/selected migration fixtures and fixture providers; four separately gated Redis cases unverified. CI retains serialized execution; hosted CI was not run. |

### Earlier recorded checks

| Recorded date / scope | Observed evidence                                                                                                                                                       | Explicit limitation                                                                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-08, CF-091    | Full unit run passed 3,896 of 3,899 cases; focused rerun passed 54 cases including the three timed-out cases                                                            | The original full-suite command failed. Do not describe it as a clean all-tests pass.                                                                   |
| 2026-12-08, CF-092    | 82 focused tests and actual checker negative proofs passed                                                                                                              | No real production quality baseline/manual accessibility pass.                                                                                          |
| 2026-12-08, CF-093    | 124 focused tests passed; unavailable local operations drill reported `passed: false`                                                                                   | No successful dump/restore or verified hosted scheduler/backup state.                                                                                   |
| 2026-12-08, CF-094    | 206 focused tests and owned-loopback failure/recovery drill passed, including two local test-alert receipts                                                             | Simulated DB readiness and fixture process shutdown; no real DB outage or live delivered alert.                                                         |
| 2026-12-08, CF-095    | 128 tests across seven files; final 11-case suite, app/desktop/test typechecks and deterministic generator passed; lint: 1,417 files, zero errors, 49 reviewed warnings | One concurrent-load generator rerun failed before the final idle pass. Install dry-run was not a fresh full install. Dependency audit remained blocked. |

Numbers are per recorded scope and must not be added into a coverage percentage,
unique full-suite total or production assurance score. No CF-096 verification
result is inferred here; its actual checks are recorded in the issue register
after execution. Hosted workflow configuration does not prove required branch
checks, environment approvals or notification preferences are enabled.

## Reproduce the relevant checks

Start from the reviewed commit with Node.js 22.12+ and `npm ci`; use commands from
`package.json`, not an old audit's scripts. A new clone of the current HEAD does
not include uncommitted implementation changes. These commands describe checks
to run, not successful results already obtained:

```sh
node scripts/check-published-docs.mjs --staged
npm test -- tests/unit/published-docs.test.ts
npm run typecheck
npm run typecheck:tests
npm run lint
npm test
npm run auth:check
npm run security:actions
npm run security:audit
npm run ops:check
npm run monitor:drill
```

Use [contributing](../CONTRIBUTING.md) for browser/quality harness prerequisites,
[database tests](DATABASE_TRANSACTIONS.md) for disposable fixture scope, and the
[operations runbook](OPERATIONS_RUNBOOK.md) for private provider, scheduler,
backup, restore and alert evidence. CF-098 established a production build from
an isolated NTFS snapshot; the source FAT32 workspace remains unsupported for
that proof. Retain the actual result for each revision. Do not run real database/provider drills merely to fill a
scorecard, or publish credentials/customer records as evidence.

For each release, record source revision, observation date, environment, exact
command, exit/result, evidence reference, mocked/real boundaries and failures or
skips. Assign an owner and next verification step for unresolved controls.
Revalidate after relevant source/configuration changes. No migration, deployment
or release approval is implied by this documentation update.

## CF-106 UTC timestamp semantics (2026-12-09)

Idempotency now uses explicit UTC database wall time for claims, expiry,
commit fencing and replay TTLs. Shared business defaults and history-specific
logged/activity defaults use UTC transaction time. Existing history readers' UTC
snapshots and microsecond cursor format remain unchanged. Migration 0057 changes
99 defaults across 62 tables; metadata comparison confirmed no other schema
changes. No historical values are shifted or deleted. See
[UTC timestamp policy](UTC_TIMESTAMP_POLICY.md) for scope, rollout and historical
triage. Independent auth defaults and genuine timestamptz clocks are outside
this change.

| Local check                                 | Observed result                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Original non-UTC reproduction               | Three expected failures before the runtime/default fix; retained as negative evidence                  |
| Focused PostgreSQL timezone matrix          | 46 passed under each of UTC, Asia/Kolkata and America/Los_Angeles; 138 executions of 46 distinct cases |
| Complete real-client database suite         | 81 passed; includes three new defaults cases with production triggers and all migrations               |
| Fresh, upgrade and recovery migration smoke | All passed with 58 journal entries                                                                     |
| Focused idempotency/history units           | 79 passed (79)                                                                                         |
| Database runner units                       | 15 passed (15)                                                                                         |
| Application/test/transaction TypeScript     | Passed; application check preceded subsequent test/runner-only changes                                 |
| Lint, Drizzle metadata and production build | Passed; existing reviewed warning debt remains                                                         |

The original scoped fix attempt had three invalid JSON fixture failures in new
tests; those fixtures were corrected. The first complete test typecheck exposed
harness generic-result typing errors, which were fixed. Assertions and timeouts
were not relaxed. These failed attempts are not passing evidence.

Checks reused the owned NTFS snapshot and unchanged locked installation; no
dependency reinstall or lockfile change occurred. Saved per-stage JSON hashes, results, durations and current input fingerprints
are in ignored test-results/cf106. The temporary snapshot and its full logs
were removed between sessions. On 2026-12-10, excluding only the four documented
publication changes reconstructed the exact successful source digest across
all 1,805 original files; runtime and test source identity was preserved.
The final documentation guard passed with 64 selected documents and zero
reported issues; all eight documentation clone/link rehearsal tests passed.
The database suite and smoke checks preceded the matrix runner addition; the
final runner itself was exercised by the complete three-zone matrix. Database
queries are real PostgreSQL/Neon HTTP; scoped identities/providers are fixtures.
No hosted database, Redis, browser, native release or live provider proof is
implied. Full unit coverage and the complete unrelated transaction suite were
not rerun. Application migration 0057 was pending at implementation; the requested
application database execution and verification are recorded below.

## Application migration update: CF-106 (2026-12-10)

At the user's request, `npm run db:migrate` applied
`0057_utc_timestamp_defaults` to the configured application database and exited
zero. Preflight found 61 historical receipts with 0056 latest and only 0057
pending. Postflight found 62 receipts; the latest timestamp and SHA-256 matched
the reviewed 0057 journal entry and SQL. No migrations remain pending.

All 99 changed columns across 62 tables retain timestamp-without-time-zone types
and now have the explicit UTC default. Whole-row aggregate fingerprints and
counts for 13 checked business/history tables were identical before and after.
This is verification of those tables, not a backup or an audit of every stored
timestamp's historical meaning. No historical offset repair was performed.
Private before/after reports are retained under ignored test-results/cf106.

## CF-053 follow-through: tenant RLS preparation (2026-12-10/11)

The source now includes a frozen 75-table ownership inventory, inert migration
0058 with 98 policies on 49 protected tables, and the restricted Neon HTTP
transport. Tenant service queries and atomic outbox/idempotency writes use an
explicit organization boundary. Application mode remains the default. RLS mode
requires separate tenant/private URLs and rejects unsafe tenant roles or missing
table enforcement before business queries. Old partial rollout scripts fail
unconditionally. See [the rollout guide](../scripts/rls/README.md).

Completed local evidence: 2,432 affected unit cases across 56 files; 57 focused
inventory/transport cases; 18 mode/connection cases; six readiness cases; and
eight billing architecture cases passed. These sets overlap and must not be
added as a distinct-test total. The migrated PostgreSQL suite passed 175 cases
across nine files, including 94 RLS cases with a separate non-owner login,
table-by-table reads, private-global-table denial, client/invoice service calls,
shared identity column restrictions, derived children and atomic rollback.

The full legacy transaction suite passed 619 cases across 27 files; four cases
in the Redis sign-in-failure integration file were skipped because live Redis
testing was not enabled. Fresh/upgrade/recovery migration smoke checks passed
with 59 journal entries. Policy SQL drift and Drizzle metadata checks passed.
Lint passed with zero errors and the existing 49 reviewed warnings. Application, test and transaction typechecks passed on 2026-12-11. The production webpack build also passed locally, using placeholder configuration; its output is not a production-configured deployment artifact. The build retains the existing middleware deprecation warning.

The completed tests used source SHA-256
`346e3c439cd85602aa194c5a92db2f14134c60678a0f4204a6c7c37e8c5ed199`.
After the temporary workspace disappeared, reconstructing the two subsequent
rollout-guide edits recovered that exact fingerprint. The 1,600 installed-package
metadata entries and critical package versions match the unchanged lockfile.
The resumed typechecks first used linked dependencies. The build then encountered a FAT32 readlink failure through that link; a separate NTFS workspace with its own locked npm ci installation (lifecycle scripts disabled) was used for the successful build. Both source-only workspaces exclude application environment files. Durable
reports/logs and the reconstruction proof are under ignored `test-results/cf053-rls`.

The configured database audit found 141 owned public tables, including 66 CMS
tables outside ClientFlow's 75-table model, and a BYPASSRLS/CREATEROLE login.
A later read-only check also confirmed CREATEDB and neon_superuser membership.
The selected first hosted rollout is a fresh ClientFlow database on a separate
schema-only branch. Management account access is not configured, so that branch
and its persistent runtime roles have not been provisioned. The inert policy migration was subsequently applied at the user's request as recorded below; live RLS activation and role provisioning remain outstanding.

The source import audit reports 65 tenant-boundary consumers, two direct database
transport modules and 75 shared-connection consumers. Counts are not runtime
coverage; the readiness gate deliberately remains false. Hosted staging,
effective-grant/private-role review, complete tenant/admin/job/bootstrap workflow
coverage and coordinated activation/rollback remain outstanding. The local
fixture's privileged owner connection does not prove a production private role
is least-privileged. No hosted isolation, deployment, browser or native-release
proof is implied. CF-053 remains in progress.

## Application migration update: CF-053 / 0058 (2026-12-11)

At the user's request, `npm run db:migrate` applied `0058_tenant_rls_policies` to the configured application database and exited zero. Preflight found 62 receipts, 0057 latest, only 0058 pending, and no conflicting policy names. Postflight found 63 receipts with the exact journal timestamp and SHA-256 `d444b15973b0159c11a0e691955d046fbd7870f2fff708cd64bb6978b762f7c1`; no repository migrations remain pending.

All 98 policies on the 49 protected tables are installed with the expected permissive/restrictive kinds, PUBLIC target and command/USING/WITH CHECK shape. All 141 public tables retain disabled/unforced RLS and unchanged ownership/table grants. Role attributes and unrelated policies are unchanged. Whole-row fingerprints/counts for 13 checked business/history tables match before and after; this is not an audit of all stored data or concurrent writes elsewhere. Private reports are retained under ignored `test-results/cf053-rls/migration-{before,after}.json`. No staging resource or runtime role was provisioned. CF-053 remains open for hosted role/workflow verification and coordinated activation.

## Native verification accepted (2026-12-11)

Both jobs passed in [GitHub Actions run 48728398425](https://github.com/kapoor08/ClientFlow/actions/runs/48728398425) for source commit `910ac60551b91b74ae77fe745a5ca7c88f16625a`, attempt 1. Each actual DMG was mounted read-only on macOS and its executable architecture checked with `lipo`. Both runners were ARM64; the x64 image was cross-built. This establishes image identity and architecture, not launch compatibility on Intel hardware or signed-release acceptance.

| Image                      | Executable CPU | Bytes     | SHA-256                                                            |
| -------------------------- | -------------- | --------- | ------------------------------------------------------------------ |
| `ClientFlow-mac-x64.dmg`   | x86_64         | 125210507 | `71981514c8938fcf259cec7ad0f62711448d7637d54185daa1f6635a0c347e80` |
| `ClientFlow-mac-arm64.dmg` | arm64          | 121132090 | `a9eac8e2b0df6f526de1d36fb7d27ce44d43751d84631e83becab4700cee129e` |

Both images and their reports were downloaded and independently checked for byte count, UDIF trailer and matching SHA-256. Their reports identify the clean source checkout, run and attempt. Private local reports/images are retained under `test-results/cf078/`; the accepted evidence report is `native-evidence.json`. CI artifacts are unsigned validation outputs; no public release was published.

The verification-only branch `codex/cf-078-native-verification-20261211062430311` contains a deliberately minimal desktop build snapshot: 29 byte-matched source/build inputs plus three bootstrap metadata files. It is not the complete application and must not be merged into main. The actual application checkout was not committed or pushed. Git web deployment was disabled in the candidate snapshot.

The first native attempt failed during installation with npm 10's override resolver. Pinning Node 24.17.0 and npm 11.13.0 made both jobs pass using the same frozen lockfile; no dependency versions or lockfile were changed. Locally, **37 focused tests passed** (24 artifact/download tests and 13 signing regressions), along with test typechecking, desktop TypeScript build, changed-source/test ESLint and action pin validation. Tested source/build inputs were rechecked against the accepted candidate and saved local reports before completion. No migration is required.

## CF-079 signing follow-through (2026-12-11)

**CF-079 follow-through (2026-12-11): signing identities unavailable.** The user confirmed they do not have Apple or Windows signing identities. Read-only GitHub inspection found no expected repository signing secret names (HTTP 200), environment endpoints returned HTTP 404, and the signed workflow was absent from registered workflow inventory. No local builder signing variables were present. The candidate workflow now pins Node 24.17.0/npm 11.13.0 before frozen-lock installation, matching CF-078's successful native toolchain; dependencies/lockfile were not changed. **38 focused tests passed**, including a new resolver-order regression; complete test typechecking, desktop TypeScript build, changed-test ESLint, action pin validation, formatting and scoped whitespace checks passed. Exact tested input fingerprints were rechecked. No signing/notarization, environment/secret provisioning, workflow dispatch, installer execution, public release or migration was performed. CF-079 remains open pending real identities, protected environment/workflow provisioning, all three native signed candidates, lifecycle and publication evidence. See [signing requirements](DESKTOP_SIGNING.md).

## CF-082 activation follow-through (2026-12-11)

**CF-082 follow-through (2026-12-11): implementation hardened; staging/production activation pending.** The user confirmed this is a portfolio project intended for a possible real launch; production acceptance requirements remain intact and an isolated staging rehearsal is the next operational target. Both database-release jobs now pin Node 24.17.0/npm 11.13.0 before frozen-lock installation, and the complete unit selection uses at most two concurrent workers. No dependency versions or lockfile changed. **72 focused release/migration/operations tests passed**, plus complete test typechecking, operations inventory, action pin validation, changed-test ESLint, formatting and scoped whitespace checks. Tested source fingerprints were rechecked. Read-only GitHub inspection found no migration secret among repository secret names (HTTP 200), environment endpoints returned HTTP 404, and the database-release workflow was absent from registered inventory. Read-only database inspection confirmed the configured connection owns all 141 public tables, bypasses RLS and can create roles/databases; separate tenant/privileged/migration connections and provider-management credentials were not configured. Hosted protection/promotion settings and a real restore were not verified. See [activation gates](DATABASE_RELEASES.md) for the staging-first sequence and dependencies on CF-053 role separation and CF-093 recovery evidence. No migration, schema/grant/data change, environment/secret change, workflow dispatch, restore, application deployment or promotion was performed. The prior PostgreSQL compatibility drill remains representative historical evidence; no new deployed-binary or integration-drill result is claimed.

## CF-090 enforcement follow-through (2026-12-11)

**CF-090 follow-through (2026-12-11): required-check enforcement fixed in source; dependency audit still blocked.** Read-only GitHub inspection found an active main ruleset requiring only `Typecheck · Lint · Test · Build`, not the separate dependency-security job. The required job now explicitly depends on security, runs with `always()` and fails its first-step guard unless the security result is exactly `success`; failure, cancellation, skip and missing results are rejected before checkout/build. Security and required verification jobs use Node 24.17.0/npm 11.13.0. **45 focused tests passed**, including five real guard subprocess cases, plus complete test typechecking, all 32 action references across seven definitions, changed-test ESLint, and the actual CLI proof (clean=0, known high=1, unavailable=2, mutable action rejected). The current real audit returns 1: one high and ten moderate affected packages, one blocked, zero exceptions. A separately installed node-gyp 13.2.0/tar 8.1.7 candidate was rejected after the real Electron worker aborted on Windows following streamed fixture header extraction; the installed baseline passes the same fixture and rejects bad checksums. No candidate override or root package/lock change was adopted. Source/dependency fingerprints were verified, original triage dates/deadlines remain, and no exception was added. Hosted publication/failing-passing verification and compatible patched desktop tooling remain required. No GitHub settings, application data, migration, deployment or installer release changed. See [current security evidence](../DEPENDENCY_SECURITY.md#current-follow-through-2026-12-11).

## CF-093 operations follow-through (2026-12-11)

**CF-093 follow-through (2026-12-11): cron outcome fixed and current local recovery verified; hosted acceptance pending.** A provider subtask marked skipped (including housekeeping's Stripe reconciliation) now classifies as partial rather than fully succeeded; top-level whole-job skips and failure precedence are preserved. **37 focused unit tests passed**, including six new classification cases, along with complete test typechecking, source operations inventory, all 32 action references, changed-source/test lint, formatting and scoped whitespace checks. The actual PostgreSQL 17.12 local drill passed both real cron cases (unauthorized cleanup denial, authorized expired-session removal, safe repeat, skipped-provider classification and thrown/partial failure recognition) and native pg_dump/pg_restore using the current 59-entry migration history. Restored schema/data/sequence/function/trigger fingerprints matched across 76 tables and 287 constraints; archive corruption was rejected and a post-checkpoint write was absent after recovery. The 369136-byte synthetic archive took 643 ms to dump and 3714 ms to restore/verify; these fixture measurements are not production RPO/RTO. The blank operator template correctly exits 1 with all 20 checks pending. Private evidence is in test-results/cf093; the owned loopback fixture was stopped and generated databases cleaned. No configured application database, provider settings, scheduler, alert destination, dependency version or deployment changed. Hosted schedules/alerts, actual provider archives/PITR, storage/config recovery and launch recovery objectives still require authenticated provider/operator evidence. See [operations runbook](OPERATIONS_RUNBOOK.md).

## CF-094 independent-monitor follow-through (2026-12-11)

**CF-094 follow-through (2026-12-11): probe content validation hardened; hosted acceptance remains pending.** JSON readiness and both HTML surfaces now require an exact case-insensitive media type, allowing charset parameters while rejecting misleading substring matches such as application/jsonp and text/html-malformed. **37 focused tests across three files passed**, including seven new media-type cases, actual readiness handler and emergency UI regressions. Complete test typechecking, changed-source/test ESLint, all 32 action references, formatting and scoped whitespace checks passed. The owned-process drill passed simulated database-readiness failure, actual fixture app-process loss, independent local fallback reachability, two local alert receipts, recovery and fallback-process loss. Disabled configuration exits 2 and cannot produce a healthy report. Source fingerprints were rechecked. Read-only GitHub workflow inventory returned HTTP 200 with no external-monitor workflow registered; repository-variable inspection returned HTTP 403, so hosted enablement could not be verified. No hosting settings, variables, recipient configuration, public page, application database, dependency files or deployment were changed. The drill explicitly retains realDatabaseOutageTested=false and liveNotificationDeliveryVerified=false. Independent publication, reviewed host/recipient ownership, monitor activation, a supervised hosted database-outage/recovery exercise and delivered-alert evidence remain launch requirements. See [operations runbook](OPERATIONS_RUNBOOK.md). No migration is required.

## CF-095 hosted clean-install acceptance (2026-12-11)

**CF-095 completed; hosted clean-install verification accepted (2026-12-11).** Stable Node version admission now rejects malformed/unsupported values. Schema modes invalidate old candidate/report files before version admission and publish outputs only after both generations and reviewed-baseline validation succeed; failure, nondeterminism and invalid CI source context leave no approval artifact. Successful checks write nonsecret schema hashes and source/run context. **70 focused tests across four files passed**, including actual runner subprocess rejection cases, runtime/offline schema equivalence, maintained columns and dependency-policy regressions; complete test typechecking, pinned CLI generation, changed-source/test ESLint, all 35 action references, formatting and scoped whitespace checks passed. [Hosted Linux run 48776743055](https://github.com/kapoor08/ClientFlow/actions/runs/48776743055) performed a real frozen-lock npm ci with lifecycle scripts disabled and generated two matching schemas using Better Auth/core/auth 1.7.25 and Node 24.17.0/npm 11.13.0. Downloaded evidence matches clean source commit 83796f0e32e706e05423ed30a8d573d795f763bd, run/attempt and normalized schema SHA-256 3a0b06d5024430a32a72a4b66af6b7d4e0d2d5ac06e5debc5e54e3b0ad2a3696. Nine auth/toolchain inputs were byte-matched against this checkout; the separate minimal CI-only branch must not be merged into the complete application. No root application commit/push, dependency version/lock change, deployed secret rotation, migration or application deployment was performed. Lifecycle/native installs, full hosted app tests and production sign-in are outside this scoped proof. The separate CF-090 dependency audit remains blocked; its required security gate was retained. See [auth tooling procedure](../CONTRIBUTING.md#reproducible-auth-tooling-cf-095).

## CF-096 documentation follow-through (2026-12-13)

**CF-096 follow-through (2026-12-13): documentation reconciled and publication checks hardened; reviewed publication pending.** Updated README, architecture, contributor setup and the feature/evidence matrix to distinguish CF-078 native image proof, CF-095 hosted auth reproduction, validated Node/npm tooling, inert 49-table RLS policy coverage and remaining hosted/signing/security work. Historical changelog notes are explicitly scoped. The publication manifest now includes five root guides, including dependency security and the changelog. Strong local-link/fragment/image/reference/HTML and path checks apply throughout selected and recursively linked Markdown; linked JSON and .env.example are scanned for supported credential patterns. Fine-grained GitHub token detection and rejection-before-link-reporting prevent supported credential values from appearing in diagnostics. Staged validation now requires both index membership and working-tree/index content parity. The real temporary commit/clean-clone test covers supporting files, credential rejection, non-README fragments, unstaged changes and private-file exclusion. The live working-tree scan passes; the application index has existing publication-content differences, which are intentionally rejected until reviewed staging/commit/push. No application index was changed, no application commit/push or deployment was performed, and no migration is required. Current checks and counts are recorded in test-results/cf096; this is a proposed documentation snapshot, not an immutable released revision or a production reassessment.

## CF-097 client-note transport follow-through (2026-12-13)

**CF-097 clients follow-through (2026-12-13): note activity now uses neutral DTOs; broader module rollout remains pending.** Added an explicit ISO-valued ClientNoteDto and server-only allowlist mapper, removed the note service self-import/type ownership cycle, and mapped activity in both actual detail/edit page adapters before browser props. Nullable authors and legacy note types remain intact; internal tenant and future service fields are omitted. All client presentation components now participate in the boundary rule, with an exact note-editor Server Action exception. The rule also rejects bare Node built-ins, pg subpaths and direct node_modules-path bypasses. Focused transport/page/permission and actual ESLint cases passed, along with scoped application/test typechecking, neutral desktop contract compilation and changed-file lint. No dependency version, query/permission policy, persistence schema, public API version or action mutation result changed; no migration is required. Other module/presentation type imports and transitive-graph enforcement remain explicit rollout debt. This is local cross-adapter/unit evidence using service/auth/query fixtures, not a live browser/provider/database exercise. See [architecture follow-through](SYSTEM_ARCHITECTURE.md#client-note-transport-follow-through-cf-097-2026-12-13).

Follow-through validation (2026-12-13): **273 focused tests across four files passed**, including 25 actual ESLint boundary cases and three mapper/detail/edit note-transport cases. Scoped application/test typechecking, desktop compilation of neutral shared contracts and changed-source/component lint passed. These use service/auth/query fixtures; no new live browser/provider/database, production build or hosted rollout result is claimed. No dependency or migration changed.
