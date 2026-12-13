# Database transactions

## Tenant runtime batches (CF-053 follow-through)

`dbForTenant` preserves the shared application connection by default. In opt-in
RLS mode its Neon HTTP transport prefixes each query and whole batch with a pinned
search path, bound transaction-local organization and runtime role/policy guard.
The prefix and business operations execute in one transaction; mapped results
exclude the prefix. There is no privileged fallback or interactive callback.
`commitTenantMutation` and `commitTenantBatch` retain actor context and outbox
atomicity inside that tenant transaction. Idempotency claim/commit/release use
the same explicit organization boundary. Existing SQL tenant predicates remain.

Only trusted server authorization can select the tenant. Auth bootstrap, global
provider/worker discovery and platform administration require the separate private
connection and their existing guards. A private connection string is not evidence
of reviewed production grants. See [RLS rollout](../scripts/rls/README.md) for the
75-table classification, inert policy migration 0058, local tests and outstanding
hosted role/activation requirements. RLS is still disabled in the configured DB.

## Project/client admission (CF-103)

Migration `0055_project_client_liveness.sql` adds a project admission trigger.
Active-project inserts and writes that set `client_id`, `organization_id` or
`deleted_at` require an existing, non-deleted client in the same tenant. The
trigger locks that client with `FOR SHARE` until transaction completion;
`FOR KEY SHARE` would not conflict with a soft-delete's non-key update.

If client archival commits first, project creation, reassignment or restoration
fails. If the project write commits first, archival may then proceed and the
historical relationship remains. A rolled-back archival does not invalidate the
waiting project write. This is admission-time liveness, not a rule preventing
client archival whenever projects exist. Archived project records skip liveness
admission, but the existing validated, deferred composite tenant FK still applies.
No historical rows are rewritten or guessed into new relationships.

Application preflight checks remain for useful early 404 responses. Restore now
validates its current client too. Project update/restore writes repeat their
active/archived state predicates and inspect returned IDs; a lost race returns
409 rather than claiming success for a zero-row write. The exact trigger error
is mapped through wrapped database causes to a safe domain conflict in session,
API-key command and service paths. Other database failures are not mislabeled as
client conflicts. Audit/outbox work remains in the mutation transaction.

The real-client database suite uses dedicated connections to the sealed owned
fixture through its loopback WebSocket proxy. Tests observe `pg_blocking_pids`
before committing or rolling back competing transactions. This preserves actual
PostgreSQL row locks and the application's Neon HTTP statements. The connection
helper accepts only the disposable target and runner-supplied local proxy port;
it never selects application credentials or a remote target.

The new migration is tested on disposable databases. **The configured application
database still needs migration 0055 applied** using `npm run db:migrate` after
review. Trigger SQL is outside the repository's narrow automated nullable-column
expansion lane; that release check remains strict. DDL uses transaction-local
5-second lock and 60-second statement budgets and fails atomically if busy.
Runtime row locks can contend; deadlock/serialization failures retain the normal
database failure/retry policy. This change does not enable RLS or claim that
every client/project lifecycle race is serialized.

## Local verification and invoice reads (CF-099, 2026-12-09)

Use `npm run test:related -- <changed-source-files>` for edit-time unit feedback.
After focused regressions pass, use `CLIENTFLOW_DATABASE_TESTS=1 npm run test:all:local`
for full unit coverage and both disposable PostgreSQL suites. On PowerShell set
`$env:CLIENTFLOW_DATABASE_TESTS='1'` before running npm. The local service must
meet the prerequisites in [the real-client gate](#real-client-database-gate-cf-084).
The runner rejects filters, ignores application credentials, stops on failures
and records each stage's duration/exit code. It does not run Redis-only, browser,
native packaging or live-provider tests. See [the faster feedback workflow](../CONTRIBUTING.md#faster-local-feedback-cf-099).
Git-based inventory/ignore checks receive an ownership allowance for the exact
executing checkout only, scoped to child processes. This supports Windows
sandbox/background account changes without a global `safe.directory` setting.

The test-only HTTP gateway uses a bounded 16-connection pool. Every request
retains the original SQL and batch transaction boundaries; `DISCARD ALL` clears
session state before returning the connection and replying. Failed resets destroy
the connection. A database regression verifies reuse of the same backend without
cross-request session values, including after rollback. The two transaction
workers own separate schemas; the real application-client suite stays serialized
to protect its shared recovery queue. This changes test infrastructure only;
the application still uses its Neon HTTP transport.
Fixture table/primary-key cloning now executes its original DDL inside one
atomic PostgreSQL setup block rather than committing each statement separately.
Historical migration, rollback, concurrency and domain-state assertions remain
unchanged; PostgreSQL still creates and enforces the actual tables and checks.

`server/invoices/read-access.ts` supplies the same read predicate to invoice
lists/counts/search, detail and PDF data, and portal invoice lists. Owner/admin
membership grants workspace reads. Other staff roles and unknown roles cannot
gain administrative invoice authority through a sidebar or a stray override.
Client membership requires effective `portal-invoices.visible`, a verified active
account, exactly one non-deleted client with the matching contact email in the
selected tenant, and an invoice linked to that client. Missing, deleted,
unverified or ambiguous linkage yields no rows; a hidden module is forbidden.
Foreign record IDs return no detail/PDF, and contact joins remain tenant-bound.
API-key invoice reads retain their separate authenticated organization/scope
contract. No schema change or migration is required.

The real application database tests seed two clients in one tenant plus a foreign
tenant, and exercise authorized lists/counts/search, detail/PDF contacts, portal
reads, owner/admin access, other-role denials, visibility changes and deleted or
ambiguous links. HTTP unit tests also prove rejected reads cannot query invoice
data or invoke PDF rendering. Unit coverage budgets include the new read helper.

CF-024 implementation completed 2026-11-24.

ClientFlow keeps `drizzle-orm/neon-http`. The installed adapter supports atomic `db.batch` operations and individual SQL statements. Its interactive `db.transaction(async tx => ...)` API throws before executing the callback. There are now no callback transaction calls in server code; a source-inventory regression test prevents their return.

## Choosing an operation

See [real-client database gate](#real-client-database-gate-cf-084) for the CI checks that exercise these operations through the application client.

Use a single statement for one write. For several writes whose inputs are known before execution, build every query without awaiting it and submit a non-empty `db.batch` tuple. Generate required IDs in application code before building the batch. The adapter sends the prepared queries through Neon's HTTP transaction API; PostgreSQL commits all statements or rolls them all back. Awaiting independent writes with `Promise.all` would not supply that guarantee.

Use conditional SQL or a data-modifying CTE when subsequent work depends on an earlier mutation's result. If a future operation needs arbitrary read/branch/write interaction on a held connection, it needs a separately designed connection strategy; do not reinstate HTTP callback transactions or emulate them with independent requests.

| Operation                        | Atomic boundary                                                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Manual incident creation         | Batch: incident, initial timeline entry, component links                                                         |
| Incident metadata                | Batch: metadata update, old-link deletion, replacement links                                                     |
| Incident state update/resolution | One conditional CTE: update the still-open incident and insert its timeline entry from the returned row          |
| Component display ordering       | Batch: every reordered row                                                                                       |
| Automatic incident creation      | Batch: incident, initial update, component link and component cache timestamp                                    |
| Account deletion scheduling      | Existing CF-023 batch: deadline update and session revocation                                                    |
| Account anonymization            | Existing CF-023 batch: credential/factor/session cleanup, reference updates and tombstone                        |
| Keyed v1 entity creation         | CF-025 batch: lock/fence the owned claim, insert the entity, persist the completed response                      |
| Stripe event processing          | CF-027 batch: lock/fence the live event claim, apply billing writes, insert effect intents, complete the receipt |
| Manual invoice creation          | CF-032 INSERT: lock the organization counter, allocate the number, insert the invoice and reserve its identity   |

An incident transition returns its slug only if both its update and timeline insertion succeeded. Missing/already-resolved incidents produce no timeline entry. Two concurrent resolutions of the same open incident cannot both succeed: PostgreSQL rechecks the `resolved_at is null` predicate after the competing row update. Late timeline failures roll back the state change. Metadata edits and component reorder operations remain atomic but do not promise conflict detection or serialization of an earlier read against concurrent edits.

Incident notifications and path revalidation are scheduled only after successful database work. Incident email delivery remains the existing best-effort post-commit operation, not an atomic outbox. Automatic incidents retain best-effort behavior; only SQLSTATE 23505 for the known incident-slug constraint is treated as an already-handled duplicate, including when wrapped in a Drizzle error cause. Other failures are logged by the existing handler. Stripe billing now commits durable effect intents atomically with domain changes; its conservative dispatch/reconciliation policy is documented in `BILLING_EVENT_EXECUTION.md`.

## Critical browser gates (CF-087)

Main PR/push CI runs two additional blocking jobs: `critical-browser` provisions PostgreSQL 17 and exercises the actual application with Playwright; `production-csp-browser` builds and starts the production CSP fixture and verifies allowed features and rejected script injection. Neither job uses production secrets or uploads browser authentication artifacts. A failing command fails its job. Repository administrators still need to select the checks in branch protection and verify the first hosted run after publication.

Against a disposable local PostgreSQL 17 service with database-creation privileges for `cf083` / `cf083-test-only`:

```powershell
npx playwright install --with-deps chromium
$env:CLIENTFLOW_CRITICAL_TESTS='1'
$env:CLIENTFLOW_CRITICAL_DB_PORT='5432'
node scripts/critical-tests/run.mjs
node scripts/test-csp-production.mjs
```

The critical runner ignores inherited application database URLs. It creates a random owned `cf083_` database, applies the original migrations through `npm run db:migrate`, and seeds synthetic tenants, verified users, hashed passwords, roles, subscriptions, tasks and an API key. It copies the current app sources into an owned project under ignored `test-results`, excluding `.env` files, and starts Next on fixed loopback port 3187 with an allowlist of OS environment variables and explicit synthetic configuration. A random identity file must match before readiness or test mutation; an existing app cannot be reused. The dedicated Playwright config bypasses the legacy E2E setup and never saves cookies, storage state, screenshots, videos or traces. Session credentials exist only in memory. Cleanup stops its app and drops its owned database. `CLIENTFLOW_KEEP_CRITICAL_APP=1` explicitly retains the source copy and private synthetic-data logs for diagnosis; remove these after investigating. An interrupted process can require manual cleanup of only its identified resources.

The child-only preload routes exact Neon HTTP requests to the existing real-PostgreSQL bridge; it does not replace auth, policy functions, database exports, SQL results or schema. The child uses a `localhost` connection hostname because Neon's default transformation of a numeric host produces an invalid HTTP hostname; the bridge receives the equivalent guarded numeric-loopback target. A different Neon connection target is refused. The preload is never imported by production code.

The CF-001–023 security boundaries are covered by the combined main-CI layers below. This is a coverage map, not a claim that each issue has a complete browser scenario.

| Issue area                                                                                                             | Main-CI evidence                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CF-001 stored HTML                                                                                                     | Critical comment persistence/task UI scenario, `comment-html`, `task-comments-security`, `task-rich-text` unit suites; separate production CSP browser fixture                                                                                                                                                                   |
| CF-002–009 SSO identity, token verification, signed sessions, encryption, enforcement, discovery, protocol and logging | `sso-*`, `auth-email-logging` unit suites; critical actual password sign-in and SSO-required workspace denial                                                                                                                                                                                                                    |
| CF-010–012 CRUD capabilities, overrides, task actions                                                                  | Critical owner/admin/manager/member/client direct-route matrix; `client-project-permissions`, `workspace-read-permissions`, `task-permissions` unit suites                                                                                                                                                                       |
| CF-013–018 related resources, keyed mutations, columns, time entries, support and invoice clients                      | Critical owned/foreign task/project/file controls and API-key foreign-client rejection; `v1-tenant-mutations`, `task-column-move`, `task-relationship-schema`, `time-entry-integrity`, `support-reply-authorization`, `invoice-client-integrity` unit suites; migrated tenant predicates/composite FK in the real-client DB gate |
| CF-019–020 webhook secrets and SSRF                                                                                    | Critical member webhook-route denial; `webhook-secret-access`, `webhook-network-policy`, `outbound-network-policy` unit suites                                                                                                                                                                                                   |
| CF-021–023 organization/key/IP policy and authoritative sessions                                                       | Critical API-key identity/invalid-key, workspace-switch denial, SSO/IP/suspended/subscription/platform-admin denials and real sign-out/revocation; `api-key-organization-policy`, `session-ip-guard`, `session-policy`, `account-session-lifecycle` unit suites; real-client key filtering in CF-085                             |

The authenticated matrix runs Next development mode with the existing local in-memory rate-limit policy. It does not certify production Redis behavior, production full-app CSP/build behavior, hosted Neon networking/pooling/TLS, external identity-provider interoperability, every UI action or every authorization combination. The production CSP fixture covers representative rendering, navigation, feature/provider-script compatibility and injection blocking separately; its Redis placeholders satisfy startup syntax validation and never exercise Redis operations. Existing unit/database gates remain required. CF-088 routes the broader E2E suite through the same disposable provisioning with strict workspace readiness and ephemeral state; see [isolated E2E setup](BROWSER_AUTH_STATE.md#isolated-e2e-setup-cf-088).

The browser gate also exposed mismatched dynamic segment names for upload `content` and `cancel` routes, which prevented Next startup. Both now share `[id]`; their public URLs are unchanged. A route-tree regression checks dynamic parameter consistency, and an anonymous content-upload request must reach the actual auth rejection rather than a missing route.

Local verification completed on 2026-12-08: all 13 critical browser cases passed against PostgreSQL 17.5 after executing the original 55 migrations on an owned disposable database. The production CSP fixture build/browser case also passed, alongside 39 focused regression/publication cases, application/desktop and test typechecks, focused lint and the documentation inventory/link guard. Local browser evidence used the existing Chromium cache build 1234 via `PLAYWRIGHT_CHROMIUM_EXECUTABLE`; CI installs the browser matched to the locked Playwright package. The first hosted workflow and required-check settings remain unverified. No application dependency changes, production migration or deployment were performed for CF-087.

## Real-client database gate (CF-084)

`vitest.database.config.ts` is independent of the normal unit configuration. It has no database/schema aliases, shared unit setup or dotenv loading. The only marker shim is `server-only`, which permits importing server modules outside Next's server-component runtime; the general `@` alias resolves to the repository. `tests/database/application-adapter.test.ts` imports the real `server/db/client.ts`, actual schema definitions and production mutation helpers directly, with no `vi.mock` or spies. Unit tests keep their isolated data substitutes; the older transaction suites retain their scoped fault-injection harness.

The CF-083 PostgreSQL CI job now also runs `npm run typecheck:transactions` and `node scripts/database-tests/run.mjs`. The runner creates a randomly named owned database on the disposable local PostgreSQL service, applies the original migration history through **`npm run db:migrate`**, and starts a short-lived HTTP gateway before launching Vitest. The shared migration/test namespace is `cf083_<random>`; cleanup only drops the database created by that invocation and removes its allocated SQL-copy directory.

CF-086 adds the broader `npm run typecheck:tests` CI gate covering these suites plus unit/browser/E2E/setup/mock/fixture code and runner configs. Its compiler negative probe verifies that a test-only type error fails CI; see [test TypeScript policy](../CONTRIBUTING.md#test-typescript-gate-cf-086). The narrower transaction command remains available for database-focused work.

The HTTP gateway forwards original parameterized queries to PostgreSQL and translates raw field/row/error metadata into the Neon HTTP response protocol. Batch requests execute `BEGIN`, every submitted statement, then `COMMIT` on one connection; errors roll back before returning the PostgreSQL error. The application still constructs its own real Neon HTTP client and Drizzle database, performs real HTTP requests and decodes actual database results. No query results, table definitions, constraints, triggers or functions are mocked or reconstructed. This bridge is test infrastructure, not a production database proxy or a replacement for hosted Neon verification.

The 11 real-client tests establish:

- The real Neon HTTP database class, owned database identity, migrated SQL function and Date decoding are present; callback transactions throw before invoking the callback.
- Production `commitDomainBatch` commits writes/actor context together and rolls back an earlier write when a later CHECK fails.
- Production tenant predicates narrow reads/writes, the migrated composite FK rejects cross-tenant references, and concurrent `withTenant` requests retain distinct contexts/results without later context leakage.
- Production monthly metering preserves 24 concurrent increments and isolates another tenant's three increments.
- Twelve concurrent production client-create commands contend for four remaining free-plan slots: exactly four succeed, the others fail with recognized quota errors, and the other tenant remains unchanged.
- Production incident transitions roll back when timeline insertion violates a user FK; two concurrent resolutions produce one timeline record and later changes are denied.

Every test uses the complete migrated `public` schema in its own disposable database. It does not copy `LIKE public` tables, remove constraints, rewrite migration schema references or substitute the application's database export. A separate setup file checks the owned loopback URL and runner flag before app imports. The gateway accepts only that exact generated database target. Both application URL variables are overridden in the worker; no application credentials or hosted provider secrets are needed. The runner ignores database URL values inherited from the shell and requires an explicit test opt-in.

Against an already running disposable PostgreSQL 17 service with role/password `cf083` / `cf083-test-only` and database-creation privileges:

```powershell
$env:CLIENTFLOW_DATABASE_TESTS='1'
$env:CLIENTFLOW_DATABASE_TEST_PORT='5432'
node scripts/database-tests/run.mjs
npm run typecheck:transactions
```

Run the parent command rather than invoking the config directly; the parent owns migration, transport setup and cleanup. Interrupted runs can leave owned test databases until the disposable service is discarded. To make the CI job block merges, configure it as a required check in repository settings after publication.

Evidence limits: the local gateway opens a connection per HTTP request and is not a test of Neon's production pool, TLS/authentication, network failure behavior or hosting controls. These are database/service regressions, not authenticated browser/route tests. Tenant settings do not enable RLS; explicit application predicates and tenant FKs are being tested. Broad historical-data, performance/load, full integration-suite, provider and restore drills remain separate work. No production migration is needed for CF-084.

Verification on 2026-12-07: all 11 real-client tests passed on local PostgreSQL 17.5, using the original 55-entry migration history. The 53 focused release/isolation/publication unit tests, integration typecheck, application/desktop typechecks and focused lint passed. The disposable database was removed by the runner. No hosted workflow was dispatched; its first GitHub Actions run and required-check settings must be verified after publication.

## Production behavior tests (CF-085)

The former `tests/unit/invoices.test.ts` and `tests/unit/api-key-auth.test.ts` contained local replicas of calculations, formatting, hashing and credential rules. They now import production invoice/schema and currency functions or the production API-key validator. Independent expected totals and a literal SHA-256 known-answer fixture establish results. Empty invoices follow production validation rather than the old invented zero-total policy. The unit key tests control returned driver rows and inspect bound credential/tenant predicates; real SQL filtering is separately exercised below. The invented invoice-number formatter and transition map have been removed.

`tests/unit/billing-webhook-route.test.ts` invokes the actual `POST` with raw requests signed by the actual Stripe SDK. It checks missing/tampered signatures, completed and duplicate acknowledgements, retryable incomplete/exception responses, deferred effects and contained effect-drain failure. The processor, drain, signal/logger and Next `after` scheduler are controlled boundaries in that unit suite; those tests do not prove database persistence or email delivery. `billing-webhook.test.ts` remains explicitly helper/SDK-shape compatibility coverage.

`tests/database/business-contracts.test.ts` uses the CF-084 disposable database runner with no DB/schema/auth/policy mocks. Seven service tests exercise production API-key hash lookup, real revocation/expiry predicates and tenant-bound usage updates; invoice creation with per-line rounding and database numbering; issued/paid lifecycle enforcement; and a payment-failure event through the real billing processor. Invoice operations run in a trusted production workspace-actor scope that still verifies the seeded account/membership. They are service tests, not browser authentication tests.

The billing processor case verifies persisted provider-invoice values, pending durable effects, a completed receipt and a replay that creates no duplicate invoice/receipt/effects. It never drains effects or invokes provider/email delivery. Other event families and ambiguous external outcomes retain their broader scoped integration tests; this case does not claim all Stripe flows are covered.

### Seeded mutation checks

`node scripts/check-test-mutations.mjs` first requires all 29 focused unit tests to pass, then launches a dedicated Vitest config for each seed from `scripts/test-mutations.mjs`. Its Vite plugin transforms only the named production module **in memory**, without rewriting repository files:

| Seed            | Production change                                                     | Required behavioral failure         |
| --------------- | --------------------------------------------------------------------- | ----------------------------------- |
| `invoice-total` | Add one cent to the actual invoice calculator result                  | Known multi-line total assertion    |
| `api-key-hash`  | Use SHA-512 instead of SHA-256 in the actual credential validator     | Known-answer bound-digest assertion |
| `webhook-ack`   | Return HTTP 200 for incomplete processing in the actual webhook route | Retryable HTTP-status assertions    |

The runner requires a zero-exit, successful baseline, an explicit production-transform marker, exit code 1 and a failed assertion with the intended behavioral name in the structured test report. Import/config errors, absent reports, skipped tests and a merely nonzero process are insufficient. Reports live in an owned temporary test-results directory and are removed after the run. The dedicated mutation config requires an explicit selector and is not part of the application build or normal test config. CI runs these probes after the unit suite.

These three seeds demonstrate sensitivity at the reviewed boundaries. They are not a comprehensive mutation score or proof that every possible defect is detected. Passing them does not establish deployment, native desktop, full provider, browser or production recovery readiness. No schema migration or production data modification is needed for this testing change.

Local evidence on 2026-12-07: 29 focused unit tests and eight publication tests passed; all three mutation seeds were caught by their named behavioral assertions (one calculator, one hash and four acknowledgement assertions). All 18 real-client PostgreSQL 17.5 tests passed, including the seven new service cases. Integration and application/desktop typechecks and focused lint passed. No hosted workflow was dispatched; its first run remains to be checked after publication.

## Coverage budgets and failure-path matrix (CF-089)

`npm run test:coverage` runs the maintained unit suite with the matching pinned Vitest V8 provider. `vitest.coverage.config.ts` inherits the unit-only data substitutes; instrumentation is not real SQL/provider/browser evidence. It includes maintained application, server, UI, configuration, validation, database definitions and desktop TypeScript, including unexecuted files. Generated output, tests and declarations are not part of the production denominator. Async Server Components remain browser-test responsibilities. There is no claimed universal coverage percentage or threshold derived from the number of tests.

Each of these production modules must independently meet **90% statements, 90% lines, 90% functions and 80% branches**: `server/api/idempotency-fingerprint.ts`, `server/api/v1-with-idempotency.ts`, `server/auth/module-action.ts`, `config/role-permissions.ts` and `server/outbox/worker.ts`. Thresholds are fixed in `scripts/coverage/policy.mjs`; an average cannot hide a failing critical file. Other modules are measured/report-only coverage debt, not implicitly certified by those budgets. Raising coverage percentages cannot replace the behavioral checks below.

```powershell
npm run test:coverage
npm run coverage:report
npm run coverage:prove
```

`coverage:report` writes `coverage/unit/changed-modules.json` from actual V8/Istanbul summary counts. With a supplied base SHA it compares the checked-out HEAD to that full PR-base or preceding-push SHA; the first push compares to the empty tree. Missing history or unsafe selectors fail. With no base SHA, local mode examines tracked changes against HEAD plus untracked production source. It reports whole-module coverage, not changed-line coverage. Critical budget violations fail the command after the report is written. Zero execution, missing instrumentation data and report-only budgets remain visible; they are not silently converted into passing critical results. Type-only/zero-statement modules do not prove runtime behavior. The current large unpublished working-tree changes are included in the local comparison.

CI runs instrumented unit tests, changed reporting, then a real coverage negative probe. Reports are uploaded as a scoped `unit-coverage` artifact, even on failure, retained for 14 days: summary/final JSON, an interactive single-page HTML report and `lcov.info`. No auth state, traces or entire test-results directory are uploaded. The report step still runs after failed tests/budgets to preserve diagnostics. The verification job has a bounded 30-minute allowance for instrumentation; individual coverage-suite tests have a 30-second native-IO allowance.

`coverage:prove` creates an owned temporary config, runs the actual fingerprint tests while omitting outbox-worker tests, and requires all selected behavioral assertions to pass while the real V8 provider rejects the worker's coverage budget with exit 1. It verifies the measured critical deficit and threshold diagnostic; import/config errors, failed assertions, missing reports or an arbitrary nonzero exit do not count. Probe output is separate from the main report and is removed in `finally`; no production source is mutated.

| Risk / failure                                                       | Maintained behavioral evidence                                                                                                                                                                                                                                           | Boundary / limitation                                                                                                                                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Key canonicalization, cross-operation replay and invalid keys        | `tests/unit/idempotency-fingerprint.test.ts`, `idempotency-execution.test.ts`                                                                                                                                                                                            | Actual production hashing/wrapper; controlled reservation storage in wrapper unit tests                                                                                                      |
| Quota rollback, release-store failure and ambiguous acknowledgement  | Idempotency wrapper unit cases distinguish explicit PostgreSQL quota proof from transport ambiguity; post-commit handler failure returns the durable response                                                                                                            | Unit commit/release boundaries are controlled; no claim of a simulated physical network disconnect                                                                                           |
| Concurrent keyed writes and tenant isolation                         | `tests/database/recovery-contracts.test.ts`: eight contenders, one lease winner, seven in-progress denials, one persisted client, exact cached replay and an independent tenant claim                                                                                    | Actual migrated PostgreSQL, real application client and production claim/commit functions; acknowledgement is deliberately ignored after successful commit                                   |
| Failed mutation, expired claim and stale writer/release              | Same real-client suite verifies no entity after failure, pending response, replaced generation, stale-write rollback, harmless stale release and successor replay                                                                                                        | Real HTTP batches and constraints, not replicas of reservation logic                                                                                                                         |
| Concurrent outbox ownership and stale acknowledgement                | Same suite contends eight production claimers, then replaces an expired lease and rejects the old worker's acknowledgement                                                                                                                                               | Real `SKIP LOCKED`, lease predicates and durable state                                                                                                                                       |
| Ambiguous external delivery and retry                                | Same suite injects a controlled provider callback: first outcome throws, SQL schedules retry, second invocation retains delivery identity with a fresh lease and persists completion                                                                                     | Two adapter invocations are observed; actual provider deduplication/exactly-once delivery is not established                                                                                 |
| Permanent rejection and exhausted budget                             | Real-client suite persists dead/operator-review states; `outbox-worker-recovery.test.ts` covers empty queue, delivered/skipped/stale outcomes and storage failures                                                                                                       | Unit storage/provider results are controlled; real-client cases establish persistence separately                                                                                             |
| Role configuration, per-member grants/revocations and hidden modules | `role-override-matrix.test.ts` evaluates all 16 organization bit masks and all 81 absent/false/true member override combinations for each known role/module, plus unknown/missing roles. Every resolved permission mask gates read/create/edit/delete/restore separately | Actual production resolution/action functions; supplied role config avoids DB reads. Existing direct-route/unit permission suites and CF-087's browser role matrix provide additional layers |

The older `tests/integration/idempotency.test.ts` and `domain-outbox.test.ts` retain broader scoped-schema fault-injection scenarios, including acknowledgement loss and provider adapters. Their harness boundaries remain distinct from the migrated-public-schema CI tests above. This matrix is an explicit reviewed risk inventory, not proof that every possible failure, race or role/resource combination is covered.

Local CF-089 verification on 2026-12-08 passed all **3,848 unit tests in 143 files**, the five per-file budgets, the changed-module report, and the real negative probe (35 selected assertions passed while the omitted critical module caused the required budget failure). All **24 real-client PostgreSQL tests**, including six new concurrency/recovery contracts, passed on PostgreSQL 17.5 with the original 55 migrations. Application/desktop and test typechecks and focused lint passed. Provider installation changed no existing locked package versions. No production migration or hosted workflow was run.

| Critical production module              | Statements | Branches | Functions |  Lines |
| --------------------------------------- | ---------: | -------: | --------: | -----: |
| `server/api/idempotency-fingerprint.ts` |     96.42% |   97.29% |      100% | 95.65% |
| `server/api/v1-with-idempotency.ts`     |       100% |     100% |      100% |   100% |
| `server/auth/module-action.ts`          |       100% |     100% |      100% |   100% |
| `config/role-permissions.ts`            |       100% |   93.47% |      100% |   100% |
| `server/outbox/worker.ts`               |       100% |     100% |      100% |   100% |

The broader measured unit surface remains **31.49% lines (6,136/19,484)**, **30.80% statements (6,611/21,458)**, **28.60% branches (4,893/17,104)** and **24.31% functions (1,445/5,944)**. These are V8/Istanbul counts, not percentages inferred from test totals. The local HEAD/worktree comparison reports 601 changed production modules, with 297 unexecuted by the unit suite and no missing instrumentation records. That comparison includes earlier unpublished work, not just CF-089 edits. This is visible coverage debt; passing the curated budgets does not resolve it or establish whole-application production readiness. Reports are generated under ignored `coverage/unit`; the first hosted artifact upload/required-check activation still needs verification after publication.

## Tenant context

CF-084 adds a separate CI suite using the application client and full migrated schema directly; see [real-client database gate](#real-client-database-gate-cf-084). The older scoped-schema suites below remain useful for targeted upgrade/fault injection and have different evidence limits.

`withTenant(organizationId, [query, ...])` accepts unexecuted Drizzle queries. It prepends `select set_config('app.current_org_id', organizationId, true)` in the same transaction and strips only that setup result from the returned tuple. The organization ID is parameter-bound and preserved exactly, including quotes. It is never interpolated as SQL or silently rewritten.

The setting is transaction-local; a separate context-setting request would not scope a later query. Empty IDs/batches and the retired callback interface are rejected. Callers must authorize the tenant before invoking this infrastructure helper. Do not await/execute a query and then pass its result to the helper.

The unused `setTenantContext(tx, orgId)` API was removed. There are no production `withTenant` callers yet, and RLS remains staged/disabled. This change makes the helper executable with the configured adapter; it does not wire every domain query into RLS, change database roles or activate any policies. See `scripts/rls/README.md` before planning a rollout.

## Real PostgreSQL verification

`tests/integration/http-transactions.test.ts` runs the actual status actions, automatic incident function, account lifecycle functions and tenant helper using the installed Neon HTTP adapter against PostgreSQL. Authentication, email dispatch, cache invalidation and logging are test dependencies; database responses and commit/rollback are not mocked.

The harness explicitly opts into database access with `CLIENTFLOW_TRANSACTION_TESTS=1`. It uses `CLIENTFLOW_TRANSACTION_TEST_DATABASE_URL` when supplied, otherwise the same configured `NEON_DATABASE_URL`/`DATABASE_URL` as the application. Prefer a dedicated Neon test database/branch. The database role needs permission to create and remove a test schema.

The harness creates a random `cf024_tx_<32 hex characters>` schema. It copies the relevant public table column/default/check definitions, recreates primary keys and the relevant credential/status foreign keys and slug uniqueness constraint, then seeds synthetic records. Per-query and batch transactions prepend a local search path containing only that schema, with no `public` fallback. Fixture DDL/DML and cleanup use qualified, quoted identifiers. Teardown verifies the generated name format before dropping only that owned schema. No public application records or policies are modified. An interrupted process can leave its isolated schema behind; investigate and remove only the exact test schema owned by that run.

The 16 integration cases verify successful commits and deliberately force failures after earlier writes: component FK failures, timeline CHECK failures, final anonymization failure, and a session-delete trigger failure. They reread persisted state to establish rollback. They also cover concurrent resolution, actual unique-slug errors, exact tenant-value binding, batch rollback and absence of transaction-local context in later requests. The fixture schema is not a clone of every production index, trigger, policy or historical row; these tests do not certify all database constraints or full RLS enforcement under a production role.

PowerShell example:

```powershell
# Supply a dedicated URL through your environment/secret store when available.
$env:CLIENTFLOW_TRANSACTION_TESTS = '1'
npm run test:integration:transactions
npm run typecheck:transactions
```

The integration command is separate from normal unit tests and requires working network access. It includes CF-025/026 idempotency, CF-027/028/029 billing, CF-030 monthly metering, CF-031 quota admission, CF-032 manual invoice numbering, CF-033 input validation, CF-034 lifecycle and CF-035 tax snapshots: 205 cases across nine files (54 billing, 21 monthly usage, 26 quota admission, 24 manual numbering, five invoice validation, 21 lifecycle, 14 tax snapshot and 40 other transaction cases). See `API_IDEMPOTENCY_POLICY.md`, `BILLING_EVENT_EXECUTION.md`, `PROVIDER_INVOICE_IDENTITY.md`, `BILLING_EVENT_ORDERING.md`, `MONTHLY_USAGE.md`, `QUOTA_ADMISSION.md`, `MANUAL_INVOICE_NUMBERING.md`, `INVOICE_INPUT_VALIDATION.md`, `INVOICE_LIFECYCLE.md` and `MANUAL_INVOICE_TAX.md` for their concurrency and lifecycle tests. The harness applies migrations 0035–0042 inside its isolated schema, including receipt backfill, invoice indexes, resource ownership, usage integrity, quota admission, numbering, lifecycle and tax snapshot triggers. CF-031/032/034/035 function/table references are rewritten only to the owned fixture schema and checked for public references; public application records are not modified by tests. No dependencies need installation or application deployment. Running changed code requires the corresponding migrations. No persistent Node connection pool or callback transaction is added; the existing HTTP transport remains in use.
