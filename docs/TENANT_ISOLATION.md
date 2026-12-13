# Tenant isolation boundaries (CF-053)

ClientFlow uses a shared PostgreSQL database. Tenant isolation combines authenticated tenant selection, scoped SQL and database relationship constraints. RLS remains disabled: neither an organization cookie nor a PostgreSQL setting alone is authentication.

## Queries and commands

Workspace entry points resolve the pinned CF-051 actor/organization and revalidate membership; API-key entries derive the organization from the authenticated key. Existing module, account, feature, SSO and IP rules still apply. CF-052 creation commands require explicit capabilities and reject authority fields in their canonical inputs.

`server/db/tenant-scope.ts` defines `tenantWhere(table, organizationId, ...conditions)` and `tenantRecordWhere(table, organizationId, id, ...conditions)`. They reject missing/malformed identifiers and always AND the tenant predicate outside additional conditions. An OR condition cannot widen the tenant scope. Values are bound parameters. These helpers are used in client/project/task services, task detail and assignment validation, shared project-client validation and public v1 collection reads.

Client/project update, archive and restore operations and task archive now scope the **write itself**. Earlier ownership checks do not authorize a later ID-only update. Workspace project updates validate the destination client with the same live, same-tenant guard used by shared project creation. Task detail joins and reporter audit subqueries also bind the tenant of related rows. Existing task parent-project lifecycle guards and post-fetch tenant assertions remain additional checks.

These helpers construct SQL; they do not authenticate an arbitrary organization ID, inject predicates into arbitrary database calls, authorize permissions or enable RLS. Other services retain their existing explicit tenant predicates. Raw database access remains trusted infrastructure, with intentional global operations described below. New tenant repositories should use these boundaries rather than checking tenancy only after fetching. An architectural regression test prevents the repaired ID-only core mutation pattern from returning.

## Database relationships

Migration `0051_tenant_relationship_boundaries.sql` adds nine composite foreign keys:

| Child                                            | Parent key                          |
| ------------------------------------------------ | ----------------------------------- |
| projects, client_notes                           | clients (id, organization_id)       |
| project_files, project_members                   | projects (id, organization_id)      |
| task_comments, task_attachments, task_audit_logs | tasks (id, organization_id)         |
| organization_current_subscriptions, invoices     | subscriptions (id, organization_id) |

The existing task/project/column/parent, time-entry, invoice/client and outbox relationships retain their earlier guards. User identities and global plan/role records are not tenant-owned parent keys; membership eligibility needs its existing active-membership authorization. Task assignees derive tenancy through their task and their existing database assignment guards. Support children derive tenancy through their ticket/message instead of storing an independent organization. Upload intents deliberately survive parent deletion for asset cleanup and therefore do not acquire cascading parent FKs.

New FKs cover inserts, reassignment and parent key changes even for raw SQL, admin and jobs. They are validated, deferrable and initially deferred. Existing ID-only deletion actions remain in place; deferred NO ACTION checks let cascades complete without attempting to null a nonnullable organization. Nullable invoice subscription references remain supported. Soft deletion is a lifecycle policy, not referential deletion: preflight guards reject newly selected deleted clients, while existing retained relationships can still point at archived parents.

The migration creates referenced unique indexes for tasks and subscriptions. Under a bounded lock timeout, it locks affected tables, audits links and installs constraints in the migration transaction. Existing invalid links abort the migration with `CF053_TENANT_RELATIONSHIP_PREFLIGHT`. It does not rewrite tenant IDs, reparent records, discard history or silently leave unvalidated new constraints. Concurrent writes cannot enter between the preflight and installation. A busy database or a validation scan exceeding the statement timeout fails for a later maintenance-window retry.

Before application, run the read-only `scripts/sql/tenant-relationship-preflight.sql` against the intended environment. Review each nonzero relationship count and repair using ownership evidence. Then use **`npm run db:migrate`** (`npm.cmd` on Windows). Do not use `db:push` or run a migration SQL file independently. Verify all nine named constraints have `convalidated`, `condeferrable` and `condeferred` true. Migration 0051 was subsequently **applied to the configured database on 2026-12-02** using `npm.cmd run db:migrate` at the user's request. Postflight verified its exact hash, all nine validated/deferrable/initially-deferred FKs, zero relationship violations and zero pending repository migrations. Covered tables still have RLS disabled and unforced; no database roles were changed.

## RLS and privileged operations

See [the rollout guide](../scripts/rls/README.md). `dbForTenant` provides the staged tenant transport used by workspace, portal, v1 API, billing, files, notifications, support and webhooks. Application mode preserves existing connections and predicates. Opt-in RLS mode requires separate tenant/private URLs and prefixes every tenant query or whole batch with a pinned search path, transaction-local context and a fail-closed role/policy check. Atomic outbox and idempotency mutations use the same tenant batch. A standalone SET LOCAL request cannot scope another HTTP request.

Authentication/bootstrap, membership discovery, platform administration, provider event discovery, cross-tenant workers, account lifecycle and public system data remain private operations. Their existing server authorization and explicit predicates remain required. Browser/model inputs must never select this path. A separate URL does not prove a least-privilege private role; its grants and workflow coverage still need deployment review.

The V1 inventory classifies all 75 modeled tables: 48 tenant-owned, one shared identity table with restricted SELECT visibility, and 26 global/auth/system tables. Inert migration 0058 installs 98 permissive/restrictive policies on the 49 protected tables, without enabling RLS, changing privileges or rewriting records. It was applied to the configured application database on 2026-12-11 using `npm run db:migrate`. Postflight verified its receipt/hash and all 98 policy shapes, with RLS disabled and table grants, role attributes, other policies and 13 checked business-table fingerprints unchanged. No repository migrations remain pending. Future policy/schema changes require a new inventory version and migration rather than rewriting 0058. Old partial install/enable scripts now fail unconditionally.

Before deployment, audit effective privileges, every shared connection consumer and representative tenant/global workflows. The source inventory reports consumers, not completed coverage, and its readiness gate deliberately fails. Local tests use an actual non-owner LOGIN role with every protected table enabled/forced; hosted staging, production role provisioning and least-privilege private-role verification remain outstanding. FORCE does not constrain superusers or BYPASSRLS roles. Context is not authentication and does not protect arbitrary SQL clients from choosing a different tenant.

A read-only review on 2026-12-10 found no tenant/private runtime URLs. The configured login owns 141 public tables and has BYPASSRLS/CREATEROLE; 66 additional tables are Payload CMS tables outside the 75-table application model. RLS remains disabled throughout. That read-only audit changed no roles or policies; the subsequent inert policy installation is recorded above. Use isolated ClientFlow staging first; never grant privileges or activate policies across all public tables indiscriminately.

## Verification and limits

`tests/integration/tenant-boundaries.test.ts` applies the actual migration inside a disposable schema. It tests all nine foreign insert failures, same-tenant writes, forbidden tenant reassignment, parent moves, legacy preflight rejection, nullable references, deletion compatibility and validated constraint metadata. It also tests OR-safe reads, foreign writes and workspace project client/delete denial. Raw file fixtures disable their independent upload receipt/user triggers to isolate FK enforcement; internal PostgreSQL FK triggers remain enabled. The harness keeps migration 0051 opt-in so existing suites can retain their deliberate legacy fixtures.

The tests exercise real PostgreSQL/Neon HTTP queries; identity/context fixtures are mocked. This proves the covered query and relationship boundaries, not complete RLS coverage or an adversarial production-role audit. The migration is applied and verified in the configured database; application constraints still do not serialize every soft-delete or authorization revocation with an in-flight commit.

Initial CF-053 boundary verification (2026-12-02): 3,072 unit tests across 94 files passed (14 new), and 42 PostgreSQL cases passed (31 new plus 11 creation regressions). Application, desktop and integration typechecks, changed-source ESLint and formatting/whitespace checks passed. The full unit rerun used one worker and a 15-second CLI timeout after the initial concurrent run hit authentication/worker timeouts. No test or project timeout setting was changed. No production build or deployment was performed.

RLS follow-through local verification (2026-12-11): 2,432 affected unit cases, 175 migrated database cases (94 RLS cases) and 619 legacy transaction cases passed; four Redis integration cases were skipped. Application/test/transaction typechecks, lint, production build, policy drift, migration metadata and fresh/upgrade/recovery checks passed. These local checks do not complete hosted rollout. See [production evidence](./PRODUCTION_EVIDENCE.md) for exact scope, source identity, filesystem retry and outstanding staging/private-role/workflow verification.
