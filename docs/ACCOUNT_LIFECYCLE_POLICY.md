# Account lifecycle and session eligibility

CF-072 extends atomic anonymization with ownership-scoped verification-artifact deletion before email/session removal. See [account erasure](ACCOUNT_ERASURE.md) for credential retention, scope limits and real-database verification.

CF-073 suspends all memberships and clears permission overrides in that transaction. Workspaces left without an eligible owner are suspended, while healthy shared workspaces keep their business records. The linked policy defines retained content, billing, files, provider copies and the manual external reconciliation procedure; account deletion does not imply workspace closure or subscription cancellation.

CF-023 implementation, 2026-11-23.

`server/auth/account-eligibility.ts` owns the account lifecycle predicate. An account is eligible only if it exists, `isSuspended` is strictly false, `deletedAt` is null, and `deletionScheduledAt` is either null or a valid future timestamp. The exact scheduled-deletion deadline denies access. A tombstone denies access even if the suspension flag is subsequently cleared. Invalid lifecycle data fails closed.

## Authentication boundaries

The production Better Auth configuration installs `createSessionCreationGuard` on `databaseHooks.session.create.before`. It reads the current account from PostgreSQL before running the existing workspace/IP creation policy. Password, verified social identity, email OTP, MFA completion, SSO and desktop exchange all use Better Auth's internal session creation boundary. No identity or eligibility claim from a cookie, provider payload or submitted email replaces that account read. New accounts without a workspace still pass the existing onboarding IP exception, after account eligibility succeeds.

The global before hook also invokes `createAccountRequestGuard` for existing authenticated sessions. It reads an authoritative server session and current account state before native Better Auth endpoints such as get-session, update-user, factor management and SSO attestation. It forces authoritative session reads through the endpoint hook context, overriding a client's `disableCookieCache=false` query. A revoked database session cannot recover authority from signed cached session data, including after the account is restored. Sign-out is exempt so an unavailable account can still clear its browser session.

An unavailable account produces a generic HTTP 403 `ACCOUNT_UNAVAILABLE`. Observing one also calls Better Auth's user-scoped session revocation primitive to invalidate its other devices. A failed account read or failed revocation produces HTTP 503 `ACCOUNT_ACCESS_UNAVAILABLE`; it never proceeds to session creation or the requested account operation. Wrong passwords without an existing authenticated session do not trigger account-state lookup or disclose suspension state. Public password-reset/OTP delivery can still perform their existing proof/recovery flow; successful proof cannot mint a session for an ineligible account.

`getSessionAccess` translates these native auth errors into the shared application policy errors so protected pages, APIs and Server Actions preserve their existing denial handling. CF-022's workspace guard independently reads and applies the same lifecycle predicate. Identity-only recovery purposes still require an eligible account; Better Auth's native sign-out is the supported unconditional sign-out path. No business caller uses the reserved `sign-out` policy purpose.

SSO identity resolve/link queries now also exclude tombstoned users. Desktop exchange checks a denied/null session result before writing its session cookie. Its one-time token remains consumed on a denied exchange; a later retry requires starting a new exchange flow.

## Scheduled deletion and completed deletion

| State                            | Sign-in and protected access                                            | Deletion behavior                                                                      |
| -------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Active account, no deletion date | Permitted subject to normal workspace policy                            | May request deletion if existing ownership blockers allow it                           |
| Future deletion deadline         | Permitted subject to normal workspace policy; cancellation is available | Scheduling revokes all current sessions; sign in again during the grace period         |
| Deadline reached or elapsed      | Denied even if housekeeping is delayed                                  | Cancellation/rescheduling cannot reopen the account through the self-service functions |
| Suspended, tombstoned or missing | Denied                                                                  | Sign-out remains available; completed deletion is not reversible through self-service  |

Scheduling sets the 30-day deadline and deletes current sessions in one Neon HTTP `db.batch` transaction. Repeating the request preserves an existing future deadline with `coalesce`; it does not extend the grace period. Cancellation updates only a current, unsuspended, untombstoned account whose deadline has not elapsed (or is already null). These persistence predicates complement the request guard and avoid resetting expired/completed lifecycle state.

Anonymization uses the adapter's supported atomic batch rather than its unsupported interactive transaction callback. The batch deletes sessions, linked password/social/SSO accounts and two-factor secrets/backup codes along with the existing notification/push cleanup; it retains the existing reference-nulling operations. The final user update writes the anonymized identity, suspension and deletion tombstone, clears the pending date and resets verification/platform-admin/factor flags. A database batch failure propagates for the housekeeping retry without claiming successful completion. CF-024 subsequently removed the remaining server callback transactions and added real PostgreSQL commit/rollback coverage for this flow; see `DATABASE_TRANSACTIONS.md`.

## Validation and limits

`account-session-lifecycle.test.ts` uses the installed Better Auth runtime and memory adapter with the real account predicate/request/creation guards. It covers password, a mocked verified Google identity, email OTP, SSO, desktop exchange, account changes during MFA, cached cookies, restored accounts, native operations, multi-device/user-scoped revocation, storage failures, grace periods and sign-out. Provider identity verification, desktop token storage and account-row loading are test dependencies; no real provider or credential is used.

`account-lifecycle-persistence.test.ts` exercises real Neon HTTP Drizzle SQL generation and batch mapping with mocked query/transaction execution. It verifies account-scoped reads/writes, scheduling plus revocation in the same batch, preservation of the deadline, cancellation predicates, atomic anonymization statement grouping and failure propagation. These are not live PostgreSQL rollback or concurrency tests. The expanded shared-session suite tests the deadline and native-error mapping across actual layout/API/action entry points.

No migration, dependency change, live account update, deletion job, provider call or deployment is required/performed for this implementation. In particular, no real user was suspended, deleted or anonymized during validation. The configured session store is PostgreSQL without Better Auth secondary storage. Adding a secondary session store must include lifecycle revocation/cache invalidation there; direct database session deletion alone would be insufficient.

The application currently has no global account-suspension UI/mutation; organization membership suspension remains a separate tenant policy. Account lifecycle writes in the current deletion flow revoke sessions atomically. An operator directly changing global account flags in SQL must revoke sessions in the same transaction, especially if restoring an account before any guarded request has observed its suspension. No database trigger or new suspension administration feature is added.

These checks occur at admission and do not lock account state through every business operation. An already authorized request or open stream can race a subsequent suspension; no continuous stream reauthorization is added. Application/database clocks must be synchronized for deadline decisions. The cleanup is the existing application anonymization scope with factors added; this work does not certify erasure from backups, logs, providers, every historical text field or every retention system. API-key creator lifecycle/scopes, account linking policy, MFA assurance of individual providers and broader transaction repairs remain separate findings.
