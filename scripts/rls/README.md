# PostgreSQL row-level security rollout (CF-053)

**Local rollout preparation is in progress. RLS remains disabled in the configured application database.** Installing policies does not activate them. See [tenant isolation](../../docs/TENANT_ISOLATION.md).

## Reviewed artifacts

- `db/tenant-ownership-v1.mjs` classifies all 75 modeled tables: 48 tenant-owned tables (43 direct organization columns, the organization root and four derived children), shared `user` identities, and 26 global/auth/system tables.
- `drizzle/0058_tenant_rls_policies.sql` installs 98 policies on 49 protected tables: permissive allow plus restrictive guard policies, with USING and WITH CHECK for tenant writes. Shared identities receive SELECT policies only. No data, roles, grants or ENABLE/FORCE state change.
- `node scripts/rls/policies.mjs` checks SQL against the frozen V1 inventory and 0058 snapshot. `--write` prepares an unpublished migration only. Future changes require a new inventory version and migration; never regenerate applied history.
- `node scripts/rls/source-audit.mjs` inventories shared connections, tenant boundaries and direct transports, including relative imports. `--require-ready` intentionally fails: import counts cannot establish runtime coverage or approve deployment.
- Old partial templates `01-create-policies.sql` and `02-enable-tables.sql` are retired and fail unconditionally. A configuration acknowledgement cannot prove rollout readiness.

## Runtime connections

`CLIENTFLOW_TENANT_ISOLATION=application` is the compatibility default. Existing predicates and constraints remain active. The shared client uses `NEON_DATABASE_URL` or `DATABASE_URL`.

RLS mode requires **both** `NEON_TENANT_DATABASE_URL` and `NEON_PRIVILEGED_DATABASE_URL`. There is no fallback to the owner/migration URL. Different URL strings alone do not prove different database roles.

| Purpose                              | Configuration                                                            | Role boundary                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Schema migration                     | `NEON_DATABASE_URL` or `DATABASE_URL`, supplied to the migration process | Schema administration; keep this credential out of deployed RLS application traffic.                           |
| Tenant data                          | `NEON_TENANT_DATABASE_URL`                                               | Separate non-owner login without bypass or database/role creation privileges; explicit table/column grants.    |
| Auth, administration and global jobs | `NEON_PRIVILEGED_DATABASE_URL`                                           | Separate private runtime login with reviewed effective grants; preserve server authorization and auditability. |

`dbForTenant(organizationId)` receives an organization from verified workspace membership, an authenticated API key or a trusted job principal. Each query and whole batch uses one Neon HTTP transaction: pin search_path, bind transaction-local organization context, check runtime role/policy state, then execute business queries. A separate SET LOCAL request cannot scope another HTTP request. Context is not authentication. Never expose SQL credentials or allow browser/model inputs to select arbitrary organizations or the private connection. Interactive Drizzle callbacks remain unsupported.

The tenant guard rejects superuser/BYPASSRLS/CREATEROLE/CREATEDB login or current roles, membership of database/table owners, accessible public SECURITY DEFINER non-trigger functions, missing ENABLE/FORCE, and missing restrictive guards on any protected table. This is a deployment check, not proof against arbitrary catalog tampering or SQL injection. In RLS mode `/api/health` probes both connections under the existing three-second deadline; the tenant probe is metadata-only and read-only.

The restricted profile needs schema USAGE, DML on the 48 tenant tables, SELECT on the five reviewed plan/role catalogs and column-level SELECT on `identityReadColumns` of `user`. Related members and retained history authors remain visible within the tenant; identities are shared, not exclusively tenant-owned. Credentials, sessions and MFA secrets/flags remain inaccessible. Do not grant all user columns to resolve permission errors. Review function/trigger permissions, sequences, inherited/PUBLIC grants and existing policies separately.

The private connection serves authentication/bootstrap, membership discovery, platform administration, provider event discovery, global workers, account lifecycle and public system data. Some modules deliberately contain both paths. Existing authorization and predicates still apply. Provision narrowly scoped private runtime permissions separately from schema ownership. The local fixture's owner connection does not prove a production least-privilege private role. Keep migration credentials outside ordinary deployment traffic.

## Configured environment review (2026-12-10)

The read-only audit found no separate tenant/private runtime URLs. The configured login owns 141 public tables and has BYPASSRLS and CREATEROLE. None has RLS enabled or forced. Only 75 tables match the ClientFlow model; another 66 are Payload CMS tables. No live roles, policies, grants or business rows changed during the audit.

The selected approach is a fresh, dedicated ClientFlow staging database on a separate branch, initialized from repository migrations without copying the shared CMS/business data. Neon management access is not configured locally. Resource provisioning remains outstanding. Never grant privileges on ALL TABLES in public, change CMS tables, or use an owner query as isolation evidence.

A follow-up read-only check on 2026-12-11 confirmed that the current SQL role also has CREATEDB and neon_superuser membership. That allows creating a database inside the existing branch; it does not provide management API access to create a separate branch. [Neon roles belong to branches](https://neon.com/docs/manage/roles), so the chosen rollout keeps new roles and test workload on a separate branch.

### Staging provisioning target

Proposed resource names are `clientflow-rls-staging` for the branch and `clientflow_staging` for its fresh application database; these are a plan, not provisioned resources. Use the existing project's Neon Console branch creation flow with **Schema only**, which copies structure without business rows. See [Neon branch options](https://neon.com/docs/manage/branches). Create the fresh ClientFlow database within that branch and initialize it from the repository migration chain; do not run this application against a cloned CMS database. Do not drop or alter the existing shared database.

Provision migration, restricted tenant and private runtime roles only in that staging branch. The tenant role must be a SQL-created limited role, with no neon_superuser membership or owner/creation/bypass privileges. Review the private role's effective permissions separately; do not reuse the existing broad administrator URL as its production configuration. Store connection strings in the staging secret configuration, outside Git and chat. Select the staging migration URL explicitly when running `npm run db:migrate`; the repository's existing default URL still points to the shared database.

The branch requires Neon Console/CLI/API account access, or a connected Neon integration. A SQL database connection alone is not a branch-management credential. No staging branch, database or persistent roles have been created by this work.

## Deployment sequence

1. Review every shared connection consumer and privileged operation. Complete representative positive/negative workflows for tenant repositories and admin/job/bootstrap paths, including private-role grant failures. Current local cases prove the boundary and selected services, not every workflow.
2. Choose staging, provision separate migration/tenant/private roles, audit effective privileges and capture rollback. Require a non-owner tenant login with no bypass, owner membership, schema CREATE or role/database creation privileges. Grant only reviewed tables/columns and necessary functions. Do not grant default privileges to unknown future tables.
3. Install using **`npm run db:migrate`** (`npm.cmd` on Windows), with the selected staging migration credential supplied to that process. A fresh database needs the complete migration chain; 0058 was **applied to the existing configured application database on 2026-12-11** at the user's request; RLS remains disabled. This custom policy SQL is outside the automated expand-only release lane: use the reviewed bootstrap/release procedure in `docs/DATABASE_RELEASES.md`. Verify receipts/hashes, 98 policy definitions and unchanged records/ENABLE/FORCE state. Review unrelated existing policies.
4. In staging, deploy both runtime URLs and activate ENABLE + FORCE for all 49 protected tables together with RLS mode under an environment-specific maintenance plan. The runtime guard rejects partial activation. Drain incompatible writers first. Retired partial SQL files are not activation commands.
5. Exercise authentication, workspace/API/portal CRUD, billing, uploads, notifications, support, outbox/cron and account lifecycle using actual intended roles. Include missing/wrong context, parallel pooled requests, reassignment, batch rollback and owner-credential substitution. Capture role and health evidence without credentials.
6. Promote only after staging and operational review. Recheck production permissions/policies, monitors and rollback. A successful owner query is not an RLS test.

## Verification and rollback

`tests/database/tenant-rls.test.ts` uses the complete migration chain, real PostgreSQL and Neon HTTP, a separate non-owner LOGIN role and all 49 protected tables enabled/forced only in a disposable database. Cases cover predicate-free reads, absent context, foreign writes, restrictive-policy composition, shared identities/credential denial, derived children, concurrent pooled requests, atomic rollback, temp table shadowing and runtime-role rejection. Selected real client and invoice services use the restricted connection. Other database suites retain their normal application mode.

Run `node scripts/database-tests/run.mjs` with `CLIENTFLOW_DATABASE_TESTS=1` and `CLIENTFLOW_DATABASE_TEST_PORT` pointing to the owned loopback fixture (login `cf083` with the harness-only credentials; never a hosted database), the affected unit suite, application/test typechecks, policy check and migration smoke tests. This is local verification, not hosted activation.

Retain prior deployment configuration and exact policies/grants. Coordinate rollback of application mode and ENABLE/FORCE state under a maintenance plan. Disabling RLS restores application-filtered behavior and removes database row protection; substituting owner credentials into the tenant setting fails closed. Preserve relationship constraints and business records. Reaudit before reactivation.
