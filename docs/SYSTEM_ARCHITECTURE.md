# Current system architecture

Maintained entry point; documentation reconciled 2026-12-13 against the dated CF-096 source assessment (2026-12-08) and later task evidence. This describes repository structure and documented boundaries, not a production certification. Consult the [dated feature/evidence matrix](PRODUCTION_EVIDENCE.md) and [issue register](../CLIENTFLOW_PRODUCTION_ISSUES.md) for observations, open issues and verification that remains pending.

ClientFlow is a Next.js App Router modular monolith with an Electron shell. The public site, authentication, tenant workspace, client portal, platform administration, status surfaces and external `/api/v1` routes share domain services and a PostgreSQL schema. Server Actions are UI adapters; HTTP APIs remain necessary for external clients/webhooks/desktop flows. Neither adapter replaces server authorization.

| Layer                               | Responsibilities                                                                                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/`, `components/`, `providers/` | Route/page composition, client interaction and provider lifetimes. Layout policy alone does not protect actions/API handlers.                         |
| `core/`                             | Browser repositories, HTTP transport, query/mutation hooks and query keys. It is not a framework-free business-domain package.                        |
| `server/`                           | Account/tenant authorization, domain commands/services, integrations, persistence and operational jobs.                                               |
| `schemas/`, `config/`, `shared/`    | Input validation, explicit business/security configuration and shared contracts.                                                                      |
| `db/`, `drizzle/`                   | Auth/domain schemas, database constraints and reviewed migrations.                                                                                    |
| `desktop/`                          | Privilege-separated Electron window, preload/IPC and URL/browser handoff rules. Packaging/signing tools live outside the shipped application runtime. |

The production persistence client uses Neon HTTP with Drizzle. Multi-statement atomic writes use supported batches/conditional SQL rather than unsupported interactive HTTP transaction callbacks. Constraints, quota admission and tenant identity remain necessary beyond application form validation. See [transaction boundaries](DATABASE_TRANSACTIONS.md), [tenant isolation](TENANT_ISOLATION.md), [workspace binding](WORKSPACE_CONTEXT.md), [domain commands](DOMAIN_COMMANDS.md) and [quota admission](QUOTA_ADMISSION.md).

Better Auth provides authentication; account/session lifecycle and organization policy are checked server-side. Cookie-selected workspace identity is validated, and query caches are scoped to identity/session/workspace. API keys have a separate credential policy. See [session access](SESSION_ACCESS_POLICY.md), [account lifecycle](ACCOUNT_LIFECYCLE_POLICY.md), [API-key access](API_KEY_ACCESS_POLICY.md) and [query isolation](QUERY_CACHE_ISOLATION.md).

Database commits and external delivery are separate boundaries. Durable event/delivery and storage receipts support recovery; a transaction does not establish exactly-once provider effects. See [domain outbox](DOMAIN_OUTBOX.md), [mutation delivery](MUTATION_DELIVERY_BOUNDARY.md), [billing execution](BILLING_EVENT_EXECUTION.md), [storage lifecycle](STORAGE_LIFECYCLE.md) and [outbound network policy](OUTBOUND_NETWORK_POLICY.md).

Redis backs admission/rate-limiting policies. Provider integrations include billing, file storage, email/optional queueing and workspace integrations. Their credentials, retries, receipts and retention require explicit operational ownership; source code alone does not prove a deployed scheduler or provider setting is configured. See [Redis resilience](REDIS_RESILIENCE.md) and the [operations runbook](OPERATIONS_RUNBOOK.md).

Profile/authentication erasure, selected personal export and shared business retention have intentional boundaries. Logs use fixed allowlists rather than arbitrary serialization. See [account erasure](ACCOUNT_ERASURE.md), [export inventory](PERSONAL_DATA_EXPORT.md), [logging](LOGGING_PRIVACY.md) and [browser-state protection](BROWSER_AUTH_STATE.md).

Electron main-window origin checks, confirmed HTTP(S) handoff and release candidate signing are distinct controls. See [desktop navigation](DESKTOP_NAVIGATION.md), [external open](DESKTOP_EXTERNAL_OPEN.md), [artifact identities](DESKTOP_ARTIFACTS.md) and [signing gate](DESKTOP_SIGNING.md). Native artifact/signing/lifecycle evidence remains pending where recorded; a successful TypeScript build is not that evidence.

The app-hosted status components, probes and incident records share this application's runtime/database. The opt-in independent monitor uses GitHub Actions without app dependencies and a standalone static emergency page; publication, activation and real alert delivery remain unverified. See the [outage communication runbook](OPERATIONS_RUNBOOK.md#independent-outage-detection-and-emergency-communication-cf-094).

## Client transport pilot (CF-097, 2026-12-08)

`core/` includes React Query hooks, browser HTTP repositories and framework-bound
search-parameter helpers. It is not a framework-independent domain layer. Server
pages/actions/HTTP handlers adapt service results; the browser does not own
persistence models. This change establishes a clients pilot rather than renaming
folders or claiming that every module has been migrated.

| Boundary                               | Ownership and representation                                                                                                                                                                          |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/clients.ts`                    | Authorized query/service projections, including `Date` timestamps and computed counts. These are server-owned records, not browser props.                                                             |
| `shared/contracts/clients.ts`          | Explicit list/detail/project/note/access/mutation transport shapes; ISO timestamp strings, nullable project counts and nullable due dates. No framework, DB, service or validation-module dependency. |
| `shared/contracts/pagination.ts`       | Neutral pagination metadata type; `utils/pagination.ts` re-exports it while retaining runtime validation/building helpers.                                                                            |
| `server/clients/transport.ts`          | Server-only allowlist mappers. Raw records, access and pagination objects are never spread directly into responses. Adding a database/service field does not add a wire field.                        |
| `core/clients/`                        | Browser repositories and React Query adapters. `entity.ts` keeps compatibility type exports from the contracts, while form/request types still follow the shared validation schema.                   |
| Client pages, action and HTTP adapters | Initial RSC table props, load-more action and internal list/detail JSON share the same mappers. `/api/v1/clients` uses the summary mapper and retains its separate `{data, limit, offset}` envelope.  |
| Client presentation                    | `ClientsTable` and `ClientLinkedProjects` consume shared DTOs, not server service types. Display capabilities are hints; authorization remains enforced by server services/guards.                    |

Dates use one explicit string representation across RSC/actions/JSON even though
React can serialize additional values. A project count of `null` means its
visibility was withheld; it must not become a misleading zero. Client detail
JSON intentionally omits the service record's internal `organizationId` and any
future selected-only fields; existing explicit workspace access metadata remains
in the list response. Authorized notes remain part of the detail contract. The
versioned list keeps its existing field set and ISO JSON timestamp behavior.
DTO mapping does not replace input validation, tenant predicates or permissions.

The `clientflow-layers/client-contracts` ESLint rule checks all
`shared/contracts/**/*.ts`, `core/clients/**/*.{ts,tsx}`, `ClientsTable` and
every component in `components/clients/`. Contracts may only import/re-export types from other
contracts. Pilot browser files cannot import server services/DB modules, including
type imports; the table's specific Next Server Action adapter is an explicit
exception. The note editor may import only its reviewed `server/actions/client-notes` adapter; other presentation files receive no action exception. Bare and `node:` built-ins, `pg` subpaths and direct `node_modules` paths are rejected. Relative and `@/` paths are normalized, and literal imports,
re-exports, `import()` types/expressions and `require()` are checked; computed
imports are rejected in this scope. The normal lint job applies the rule, and
unit tests exercise the actual ESLint configuration with positive/negative source
snippets. This is a scoped direct-import rule, not a whole-repository transitive
dependency graph or a substitute for `server-only` protection.

The pilot tests compare actual list HTTP handler/browser-repository output with
initial page props and the load-more action, check detail/null/allowlist behavior,
and retain existing permission/pagination regressions. Service/database and auth
dependencies in those transport tests are fixtures; they are not a new real DB,
hosted browser or provider exercise. The standalone desktop compiler also checks
the neutral contracts without pulling Next aliases or form-validation packages
into Electron.

Other modules and some presentation service-type imports remain migration debt. Client-note activity was completed as a follow-through on 2026-12-13; see below. Extend the pattern one module at a time: identify callers,
define the transport contract, add explicit mappers, convert page/action/HTTP and
presentation boundaries together, then expand the lint scope and behavior tests.
No production schema/migration, URL version or folder-wide rename is required.

## Client-note transport follow-through (CF-097, 2026-12-13)

Client note persistence records are owned by `server/client-notes.ts` (`ClientNoteRecord`); that module is server-only and no longer imports its own re-exported presentation type. `ClientNoteDto` lives in the neutral clients contract and contains only id, client id, note type/content, nullable author id and ISO created/updated timestamps. The server-only `toClientNoteDto` mapper allowlists those fields. Both the actual detail page and edit-page loader apply it before passing activity to `ClientNotesSection`, so internal organization and future persistence fields do not cross that boundary. The schema module retains a compatibility wire-type export; the server retains a record-type alias.

The note editor consumes the DTO and its existing form-choice constants, while mutations still use the same authenticated Server Actions and workspace/permission guards. No note HTTP endpoint, action result contract, database schema or URL version changed. Legacy note type strings and null author references are preserved. The lint scope now includes the clients component barrel and all client presentation components, with exact per-file Server Action exceptions.

This closes the note-activity gap within the clients pilot. It does not migrate the rest of the application or add a transitive dependency graph. Identified next slices include the service-type import in `ProjectsTable` and the server-owned task type imported by `core/project-templates/entity.ts`; those need their own complete contract/mapper/adapter/presentation changes and regression checks. Browser repositories and React Query code in `core/` remain infrastructure, not a pure domain layer.

## Local verification infrastructure (CF-098, 2026-12-08)

The clean-install verification uses an isolated source snapshot and the existing
lockfile; it does not replace dependencies in a concurrently edited workspace.
The maintained production build explicitly selects Webpack. The status sitemap
is request-time database work, so generating a production bundle does not require
an incident database connection.

The local transaction runner provisions and migrates an owned disposable
PostgreSQL database, then runs the existing real Neon/Drizzle transaction tests
through a guarded loopback transport. It strips inherited application secrets;
the existing separate real-client database suite remains free of database/schema
aliases. These are local database checks with fixture providers, not deployed
Neon networking or live provider certification. The dump/restore drill also
passed locally with native PostgreSQL tools; hosted backups, scheduler activation
and recovery from actual provider archives still require operating evidence.
See the [dated evidence](PRODUCTION_EVIDENCE.md) and
[reproduction instructions](../CONTRIBUTING.md#isolated-verification-snapshot-cf-098).

The [2026-11-18 review](repository-context-review-2026-11-18.md) is retained as a historical starting point. Older unmaintained architecture/deployment proposals are explicitly superseded and remain private, as cataloged in the [documentation policy](DOCUMENTATION_POLICY.md#superseded-local-material-cf-096). Feature guides record their own test/evidence dates; update those guides with the code they describe. No AI orchestrator, MCP service or independently deployed domain service is established by this architecture; introducing one requires a separate design and verification.

Follow-through validation (2026-12-13): **273 focused tests across four files passed**, including 25 actual ESLint boundary cases and three mapper/detail/edit note-transport cases. Scoped application/test typechecking, desktop compilation of neutral shared contracts and changed-source/component lint passed. These use service/auth/query fixtures; no new live browser/provider/database, production build or hosted rollout result is claimed. No dependency or migration changed.
