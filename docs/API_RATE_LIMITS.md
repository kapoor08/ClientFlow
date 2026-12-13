# API rate limits (CF-056)

Implemented 2026-12-05. No migration or new dependency is required.

## Layered policy

| Request surface                                                | Bucket                           | Quota                               |
| -------------------------------------------------------------- | -------------------------------- | ----------------------------------- |
| Sensitive authentication endpoints                             | Source IP                        | 10 requests / 10 seconds, unchanged |
| Public `/api/v1` and `/api/v1/*`                               | Source IP, before authentication | 10,000 requests / minute            |
| Authenticated and authorized API key                           | Validated database key ID        | 1,000 requests / minute per key     |
| Other `/api/*`, including health and hybrid session/key routes | Source IP                        | 120 requests / minute, unchanged    |

Production quotas use shared Upstash Redis sliding windows. The v1 IP bucket has its own `rl:api:v1:ip` namespace, separate from browser API traffic and `rl:api:key`. Changing the namespace does not reset existing per-key quotas. Constants live in `config/rate-limit-policy.ts`; middleware chooses by exact path segment, never by an unverified key header. `/api/v10`, `/api/v1-other` and `/api/v2` remain on the general policy. Automatic OPTIONS/unsupported-method responses still encounter the IP layer but do not acquire a per-key quota through an authenticated handler.

The IP ceiling is an intentional aggregate abuse guard, **not a promise of unlimited keys per IP**. Two keys can each make 1,000 requests within a minute without encountering the old 120-request browser bucket. Enough concurrent keys or unauthorized traffic can still exhaust the shared 10,000-request ceiling. Calls using the same key share its quota across IPs and all v1 resources. A key attached to a browser/hybrid endpoint still encounters that endpoint's general IP limit; integrations should use v1.

Every v1 attempt consumes the IP bucket, including missing/invalid credentials. Only a valid key whose organization, IP allowlist and subscription pass the existing access policy reaches the per-key limiter. Successful admission schedules the existing best-effort last-used/monthly accounting. Downstream validation errors and idempotency replays consume quota; rejected key quotas do not schedule accepted-usage accounting. Authentication, tenant policy and idempotency still run in their existing order.

## Response contract

| Header                                                                     | Meaning                                                                                       |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `X-RateLimit-Limit`                                                        | Size of the primary bucket                                                                    |
| `X-RateLimit-Remaining`                                                    | Nonnegative remaining quota at the limiter decision                                           |
| `X-RateLimit-Reset`                                                        | Reset timestamp in **Unix milliseconds**, retaining the existing middleware contract          |
| `X-RateLimit-Scope`                                                        | `api-key` after a key quota decision; otherwise `ip` for middleware decisions                 |
| `X-RateLimit-IP-Limit`, `X-RateLimit-IP-Remaining`, `X-RateLimit-IP-Reset` | Additional v1 aggregate IP metadata, attached by middleware independently of the key response |
| `Retry-After`                                                              | Integer seconds on quota rejection; rounded up and at least one second                        |

An authenticated handler replaces the primary IP metadata with the current key metadata on successful responses, validation/business errors and key-quota 429s. The explicit `IP` headers remain available to describe the separate ceiling. IP rejection returns 429 before route execution with scope `ip`. Key rejection returns 429 with scope `api-key`. Invalid credentials do not invent a key quota; the middleware IP metadata still applies.

Production limiter failures/timeouts fail closed with 503 and `Retry-After: 30`, without fabricating remaining quota. A route-level key limiter failure can still have the valid IP-layer metadata from middleware; it does not imply a successful key decision. Local fallback remains development-only, bounded and process-local, using the existing resilience implementation. Rate decisions do not represent distributed DDoS protection or a hosting capacity guarantee.

Quota-bearing v1 responses and rejections are private/no-store. Successful general API responses retain the route's existing cache policy. Existing JSON envelopes and status classification are retained. No raw key, key ID, tenant ID or source IP is included in quota headers. Clients should honor Retry-After, add jitter/backoff and avoid immediate retries.

## Request and replay isolation

`authenticateApiKeyRequest` records the limiter result against the actual Request object in a WeakMap. The v1 response decorator applies that request's metadata and removes it in a finally block. It does not trust incoming quota headers, correlation IDs or a middleware process sharing memory with a route worker. The map coordinates only authentication and response composition inside the route process.

All seven current v1 GET/POST handlers use the decorator. It wraps idempotency response composition: replayed JSON keeps its original body/status and replay marker while quota headers describe the new attempt. Quota metadata is not stored as part of the idempotency receipt. New v1 handlers must retain the shared authentication boundary and response decorator.

IP extraction retains the existing `x-real-ip`/first `x-forwarded-for` contract. Production ingress must overwrite/sanitize these headers and prevent direct untrusted backend access. This change does not verify or alter the deployed proxy trust boundary, infrastructure firewall, CORS policy, Next.js middleware/proxy naming or subscription access rules.

## Verification

`tests/unit/v1-rate-limit-policy.test.ts` sends an in-process concurrent burst through the real middleware, authentication orchestration, resilience wrapper and v1 handlers. Two keys behind one IP each receive exactly 1,000 admitted requests; exhausting A leaves B usable until its own quota is consumed. The next request for each key returns 429, and advancing the window restores admission. Batches contain up to 32 concurrent requests.

The rate provider, database, credential/organization resolution and accounting are controlled fixtures. The test is a deterministic policy/load regression, **not an HTTP benchmark against a deployed Next.js service, live Redis concurrency certification or throughput SLA**. Existing organization-policy tests separately exercise real policy/query generation with database fixtures.

Other checks cover the 10,000-request IP boundary before key validation, missing/invalid keys, forged headers on other API paths, independent concurrent request metadata, all seven handlers, fresh idempotency-replay quota headers, validation failures, reset/retry units and fail-closed outages at both layers. Existing middleware, CSP, organization policy, API error and idempotency regressions remain applicable.

```powershell
npm.cmd test -- --pool=threads --maxWorkers=1 tests/unit/v1-rate-limit-policy.test.ts tests/unit/middleware-rate-limit.test.ts tests/unit/api-key-organization-policy.test.ts tests/unit/rate-limit-resilience.test.ts
npm.cmd test -- --pool=threads --maxWorkers=1 --testTimeout=15000
npm.cmd run typecheck
npm.cmd run typecheck:transactions
```

No hosted load test, database migration, live key/account change, dependency update or deployment is part of CF-056.

Verification: **3,126 unit tests across 99 files passed**, including the shared-IP concurrent-burst regression and all seven current v1 handlers. The initial full run passed 3,101 tests across 97 files but reported two worker-startup timeouts (task controls and webhook secret controls); those two files then passed all 25 tests in a clean focused retry. No test/project configuration was changed. Application/desktop and transaction/performance typechecks passed. Changed-source ESLint has zero errors/warnings; formatting and whitespace checks passed. Identity/database/rate-provider boundaries in the load regression are fixtures. No live Redis/hosted throughput test, production build, migration, dependency update or deployment is claimed.

## CF-057: password failure state

The all-attempt auth IP limiter above is separate from password-failure protection. Five completed invalid-credential failures now require a challenge or verified email recovery; successful sign-ins do not consume the failure allowance. See [sign-in protection](SIGN_IN_PROTECTION.md) for recovery, expiry, concurrency and outage semantics. v1 and general API quotas are unchanged.

## CF-058: shared Redis availability guard

Startup now validates required Redis configuration in Node/Edge instances. Rate decisions and the sign-in failure store share a three-second operation deadline, production fail-closed circuit with single recovery probes, and sanitized outage/recovery events. Existing quota and verified-recovery policies remain unchanged. See [Redis resilience](REDIS_RESILIENCE.md) for per-operation versus request budgets, local fallback, alert wiring and rollout details.
