# API mutation idempotency

CF-025/026 implementation, 2026-11-24.

CF-106 makes every lease clock and comparison explicitly UTC for timezone-less
storage: `clock_timestamp() at time zone 'UTC'`. Pending leases and completed
replay windows use database wall time, independently of application clock skew
and pooled connection timezone. See [UTC timestamp policy](UTC_TIMESTAMP_POLICY.md)
for migration and historical-data limits.

The three v1 create endpoints (`clients`, `projects`, `tasks`) now reserve a durable idempotency key before entering their mutation helpers. The entity insert and completed replay response commit in one Neon HTTP PostgreSQL transaction. A crash or missing HTTP acknowledgement cannot leave a committed entity without its completed replay response.

## Scope and responses

The scope is the authenticated organization and opaque `Idempotency-Key`. Authentication/organization/IP/subscription admission and request JSON/schema validation still precede idempotency. A replay therefore requires current credential access; it does not bypass authorization. Keys are optional; explicitly unkeyed requests retain ordinary creation behavior without duplicate protection. A supplied empty/whitespace-only key or one longer than 200 characters is rejected with 400.

CF-026 binds fingerprints to a handler-owned HTTP method, canonical route path and API version plus canonical JSON. The organization/key uniqueness scope is unchanged: reusing a live key on another operation returns `409 IDEMPOTENCY_CONFLICT`, rather than creating an independent record or replaying another operation's response. Each create handler supplies its fixed `V1_CREATE_OPERATIONS` descriptor. The wrapper verifies the actual HTTP method; body fields, version/override headers, host aliases and query hints cannot substitute the operation. Current create endpoints ignore query parameters, so queries are excluded from the fingerprint.

Object keys are sorted recursively; JSON whitespace, equivalent escapes and equivalent JavaScript JSON numbers do not change identity. Array order, scalar types, missing versus null fields and string values remain significant. Duplicate object keys use `JSON.parse`'s last-value behavior, matching the route parser. Unicode code points are preserved without NFC normalization. Unknown submitted fields still participate even when the endpoint schema strips them. Non-finite numbers and nesting deeper than 100 levels are rejected before claim storage. This is the application's explicit JSON equivalence contract, not a claim of RFC 8785 conformance or canonicalization of dates/business semantics.

The SHA-256 input is an unambiguous JSON envelope containing fingerprint format version, API version, method, path and canonical payload. Stored digests use the `op1:` prefix. The claim primitive requires that versioned fingerprint; it no longer accepts raw-body strings. Future item-specific endpoints must include the affected resource identity, not reuse one descriptor for unrelated path parameters. If a future mutation depends on query/header data, explicitly bind those semantic inputs before using this contract.

**Legacy compatibility:** unexpired body-only hashes, null hashes and unknown fingerprint formats return `409 IDEMPOTENCY_LEGACY_CONFLICT`. They cannot establish which operation produced the prior result, so the new code neither replays nor rewrites them. Reconcile the original resource/result before submitting another request; do not automatically switch keys after an uncertain outcome. Expired rows remain eligible for replacement under the existing TTL contract. No migration/backfill attempts to infer missing operation metadata, and no old records are bulk-deleted. During rollout, expect these conflicts for unexpired legacy keys; older body-only writers also conflict with live prefixed records rather than sharing their responses.

| State/event                                                  | Behavior                                                                                                          |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Key absent                                                   | Run the ordinary unkeyed handler                                                                                  |
| No existing record                                           | Atomically insert a five-minute pending lease                                                                     |
| Matching live pending record                                 | 409 `IDEMPOTENCY_IN_PROGRESS`, `Retry-After: 3`; do not enter preparation/mutation                                |
| Same live key with a different operation/canonical payload   | 409 `IDEMPOTENCY_CONFLICT`; preserve the existing generation                                                      |
| Matching completed record within its replay window           | Return stored status/body with `Idempotency-Replayed: true`; skip preparation, mutation and side effects          |
| Pending lease expired                                        | Atomically replace it with a new ownership generation; an old worker cannot commit or release the new generation  |
| Validation/preparation fails before transaction submission   | Delete only the current still-pending owned generation, then return the existing error; corrected input can retry |
| Transaction submission fails or acknowledgement is ambiguous | 503 `IDEMPOTENCY_UNAVAILABLE`, `Retry-After: 5`; retain the claim and retry with the same key                     |
| Entity and response commit                                   | Store the response for 24 hours from completion using the database clock                                          |
| Completed replay window expires                              | A new execution is allowed, even with the same key/body; idempotency is bounded by the window                     |
| Unverifiable legacy fingerprint or missing expiry            | Legacy fingerprints return IDEMPOTENCY_LEGACY_CONFLICT; verifiable missing-expiry rows remain conflicts           |

Idempotency responses and coded denials use `Cache-Control: private, no-store`. There is no server-side waiting loop or automatic handler retry. Clients should retain the original key through 409/503 retries; choosing a new key after an uncertain outcome can create another entity.

## Ownership, expiry and atomic completion

`claimIdempotencyKey` performs an `INSERT ... ON CONFLICT DO UPDATE ... WHERE expires_at <= clock_timestamp()` with `RETURNING`. A successful claimant gets a randomly generated row ID as its opaque ownership token. Claim replacement rotates the ID, hash and lease fields; unexpired completed or pending rows are never overwritten. Reads after a conflict distinguish replay, mismatched payload and pending work. Claim storage failures fail closed before the business handler runs.

`commitIdempotentMutation` sends one atomic batch containing:

1. A row-locking CTE that requires the exact organization/key/token/hash, a null response code and a live lease. Counting zero owned rows deliberately causes a PostgreSQL division-by-zero error, aborting the transaction before the entity insert.
2. The prepared entity insert.
3. The completed response update and 24-hour replay expiry on the same owned pending row.

The first statement holds the idempotency row lock through commit. A takeover waiting on it must recheck the now-completed row/expiry. Once ownership is admitted, the transaction may finish while the original lease deadline passes; a competing worker cannot change that locked generation. Expiry checks use PostgreSQL's clock, not an application worker's clock. Strict `>` admission and `<=` replacement avoid a gap at the deadline.

The existing schema is sufficient: `response_code IS NULL` represents pending work; a non-null code represents completion; `expires_at` is the pending lease or completed replay deadline. `id` is the generation token. No schema migration, backfill or deletion of historical idempotency records is performed. Existing already-created duplicates cannot be repaired by this change. Existing ambiguous legacy rows should be investigated rather than automatically erased and retried.

## Handler contract and side effects

The v1 wrapper passes an `IdempotencyExecution` into a keyed handler. Mutation helpers validate parents, plan limits and references, then submit their **unexecuted** insert through `execution.commit(query, { status, body })`. Supported handlers must not execute the insert independently, alter idempotency records, run external effects before commit, or start unmanaged asynchronous commit calls. Future keyed mutation endpoints must adopt this contract; putting an arbitrary already-mutating callback inside the wrapper would not make it atomic.

The wrapper validates/canonicalizes the JSON response before submitting any writes. The response supplied to `commit` is authoritative for both the fresh response and replays; a later handler return value cannot change it. An unexpected exception after an acknowledged commit returns that committed response. An ambiguous submitted transaction is never released: it might already have committed despite a lost acknowledgement. CF-031 adds one explicit exception: the known database quota marker proves complete rollback, so its claim is released and HTTP 402 can be returned without retaining a failed lease. The next ambiguous request either finds the completed response or eventually reclaims an uncommitted pending lease.

Audit and webhook dispatch remain best effort after acknowledged entity/response commit. A crash or lost acknowledgement can omit those external effects; replay does not redeliver them. CF-031 moves task usage into the same database transaction as its INSERT through admission triggers, so usage commits even if its acknowledgement is lost and is not charged by replay. Different keys compete under the same organization quota lock. This is not an exactly-once external delivery/outbox implementation. See `QUOTA_ADMISSION.md` for hard admission and upload reservations.

## Verification and operations

The live PostgreSQL suite in `tests/integration/idempotency.test.ts` exercises actual v1 POST routes, mutation helpers, reservation SQL, fenced transactions and persisted responses through the installed Neon HTTP adapter. It mocks credential admission, preparation checks and audit/webhook delivery. CF-031 admission triggers and task usage recording execute in PostgreSQL. Database responses/commit/rollback are real.

The original 17 cases cover eight concurrent requests to each create endpoint, replay consistency, loss of the database commit acknowledgement after a successful transaction, response-CHECK failures after entity insertion, pending-lease recovery, stale-worker commit/release fencing, changed payloads, pre-write tenant-validation correction, organization isolation, reservation-write failure, legacy missing expiry and completed-window expiry. Seven CF-026 cases add completed and simultaneous cross-endpoint conflicts, canonical JSON replay, method/API-version conflicts, pending/completed body-only legacy conflicts and expired-legacy recovery. A database CHECK failure proves the entity rolls back when response persistence fails. The acknowledgement-loss injection allows the real transaction to commit before throwing, then verifies that retry replays its stored entity ID.

The shared opt-in transaction harness creates synthetic data in uniquely named isolated schemas, restores the relevant constraints and uses transaction-local search paths without `public` fallback. Teardown removes each owned schema. See `DATABASE_TRANSACTIONS.md` for setup, privileges and limitations. `npm run test:integration:transactions` now includes both CF-024 and CF-025 suites. The schema is a focused fixture, not a full production database clone; no public application records or policies are modified.

Unit tests in `idempotency-execution.test.ts` cover wrapper ordering, canonical JSON/replay, failure/release boundaries, no-commit misuse, duplicate submission attempts and optional/malformed keys. `task-usage-commit.test.ts` covers deferred accounting for finite/unlimited plans and existing default behavior. The existing v1 tenant regression suite remains in place with the new execution boundary.

`idempotency-fingerprint.test.ts` covers canonical payload equivalence/differences, method/route/version separation, prototype-sensitive keys, malformed operations/JSON, depth limits and legacy format recognition. The wrapper and API-key admission suites also verify fixed operation binding and method/header/query behavior.

No migration or dependency installation is required. This work does not activate RLS, change API-key scopes, add durable external delivery, repair historical duplicates, or provide an unbounded exactly-once guarantee after the 24-hour replay window.
