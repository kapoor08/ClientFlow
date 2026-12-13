# API error contract (CF-047)

First-party JSON mutation routes share `server/api/request.ts`, newly typed service failures use `server/domain-errors.ts`, and `server/api/helpers.ts` adapts them to HTTP responses. These service failures use a transport-independent module rather than constructing HTTP responses; existing specialized error classes remain supported.

| Condition                                      | HTTP status | Shared response                                               |
| ---------------------------------------------- | ----------- | ------------------------------------------------------------- |
| Invalid/empty/trailing JSON syntax             | 400         | `error`, `code: INVALID_JSON`                                 |
| Opt-in request byte budget exceeded            | 413         | `error`, `code: REQUEST_TOO_LARGE`                            |
| Missing session                                | 401         | Existing authentication response                              |
| Authenticated caller lacks access              | 403         | Existing specialized permission response or `code: FORBIDDEN` |
| Resource unavailable in the caller's scope     | 404         | Existing specialized resource response or `code: NOT_FOUND`   |
| Incompatible business state/concurrent change  | 409         | Existing specialized conflict response or `code: CONFLICT`    |
| Valid JSON with the wrong shape/invalid fields | 422         | Existing schema response or `code: VALIDATION_FAILED`         |
| Unexpected application/database failure        | 500         | `error: An unexpected error occurred.`                        |

Existing quota/upgrade (402), rate limit (429), provider/recovery (502/503), retry headers, upload codes, session-policy redirects, module details and invoice/task field metadata retain their specialized contracts. This change does not collapse them into generic domain errors.

## Parsing and validation

CF-051 binds session workspace mutations to `X-ClientFlow-Workspace`. Missing/malformed bindings return 409 `WORKSPACE_CONTEXT_REQUIRED`; a different valid current selection returns 409 `WORKSPACE_CHANGED`. An unavailable explicit membership returns 403 without choosing another organization. Authentication retains precedence. Native Server Action forms use their corresponding workspace field rather than this JSON header. See [workspace context](WORKSPACE_CONTEXT.md) for bootstrap/read compatibility, native GET streams and API-key exceptions.

CF-050 adds opt-in byte budgets to the shared reader: `readJsonBody(request, schema, maxBytes)` or `readJsonBody(request, undefined, maxBytes)`. Task/task-column JSON mutations and public task creation use a 1 MiB streamed limit. Excess returns 413 with `code: REQUEST_TOO_LARGE` before JSON parsing or mutation; within-budget field/count failures remain 422. Actual stream bytes are counted even when `Content-Length` is missing or understated. Existing callers without a budget retain their original behavior. See [task mutation limits](MUTATION_LIMITS.md).

Call authentication before reading a body wherever the existing route contract allows it, then use `readJsonBody(request)` and the route's schema. A schema can be passed directly as `readJsonBody(request, schema)` for inferred validated output. The shared reader rejects null, arrays and scalar envelopes with 422; all current first-party mutation contracts expect objects. Existing manual/schema field checks still decide which object fields are valid.

Without a schema argument, the reader retains `Request.json()`'s platform return type for existing handlers; this is a parsing boundary, not proof of field validation. Do not replace schemas with TypeScript assertions. Billing, API-key creation, notifications, push subscriptions, security policy, organization switching, branding/GST and selected admin payloads now have explicit field schemas where unchecked casts could previously reach runtime/database errors. Task/project date conversion accepts strings before the existing schema runs, so JSON objects cannot throw during date coercion. API-key expiration and integer timeout limits reject out-of-range values before persistence.

Only a `SyntaxError` thrown while decoding the incoming request becomes `INVALID_JSON`. A `SyntaxError` in business logic, a database exception, a consumed-body programming error, or a plain object containing `status`/`code` stays an unexpected failure. Do not infer public error status by matching ordinary `Error.message` strings. Approved expected failures must be thrown as a typed domain/specialized error at their source.

Expected typed domain and Zod failures are returned without error-level logging or a stack/cause/input dump. Unexpected failures retain server-side diagnostics and expose the fixed generic response. Permission-update and admin-probe handlers now use the shared adapter instead of returning arbitrary exception messages. Other first-party admin handlers also receive shared catch boundaries while preserving successful responses and authorization order.

Raw-body `/api/v1` creation retains exact text for idempotency fingerprinting, with its existing 400 parse/422 schema checks. Signed Stripe/Resend webhooks, BetterAuth/SSO protocol handlers, binary upload bodies and cron health/recovery protocols retain their own transport-specific handling. The shared reader must not consume a signed body before signature verification.

## Compatibility and rollout

Malformed syntax remains 400. Valid JSON with an invalid envelope, or a field/business validation previously treated as 400/500, now returns the documented 422/403/404/409 where applicable. Clients should branch on status and supported codes, not exact message text. Existing successful payloads and supported business operations are preserved. Typed missing-resource responses continue to scope lookup to the active tenant; a foreign identifier must not reveal that foreign resource's metadata.

Deploy the updated routes/services together. No database migration, new package, provider operation or hosted configuration is required. This change improves error classification and adds the identified missing field guards; it does not certify every business validation rule, public integration or Server Action transport. Server Actions still need their own boundary adapter if they expose these failures as structured results.

## Verification

Unit checks exercise actual route handlers and the shared adapter with controlled identity/service dependencies. They cover syntax versus envelope failures, field rejection before mutation, authorization before parsing, typed 403/404/409/422, successful 201 contracts, direct Zod failures, preserved explicit retry errors, opaque unexpected errors, and the absence of direct first-party request JSON reads outside the parser. Legacy invoice tests distinguish malformed syntax (400) from invalid JSON shapes (422).

PostgreSQL integration cases run the actual routes, services, Neon adapter and database triggers in a disposable schema. They verify 400/422 without writes, role denial, identical scoped 404 responses for missing/foreign client IDs, missing-file deletion without provider calls, invalid date objects, and full rollback plus an opaque 500 after an injected database failure. Identity/provider/delivery boundaries are fixtures; configured application business records and live providers are not used for test mutations.

Completion verification: 2,814 unit cases across 84 files and 140 PostgreSQL cases across two files passed, including 30 new unit and 14 new PostgreSQL boundary cases. The full final unit run used a CLI-only 15-second test timeout after one sign-in component timed out at the default five seconds during a parallel run. Repository test configuration was unchanged. Application/desktop/integration typechecks and changed-source lint/format checks passed.

## CF-056: quota headers

Key-quota 429 responses preserve the existing JSON error envelope and now include
limit, remaining, reset, scope and Retry-After metadata. Middleware v1 IP denials
use the same units and identify the IP scope. Reset is Unix milliseconds;
Retry-After is rounded-up seconds, at least one. Limiter outages remain 503 with
a 30-second retry hint. See [API rate limits](API_RATE_LIMITS.md) for full metadata
and the separate per-IP/per-key ceilings.
