# Rate-limit Redis resilience (CF-058)

Implemented 2026-12-06. No migration, dependency installation or quota change is required.

CF-019/056/057 already established typed outage responses, development-only local limits and password-failure recovery. CF-058 adds startup configuration validation, an outer operation deadline, a production circuit/recovery probe, decision-shape validation and consistent alert signals. The same backend guard covers rate-limit decisions and shared sign-in failure-state operations.

## Configuration and startup

Next's root `instrumentation.ts` exports `register`, which validates configuration in both Node and Edge instances before they become ready. It imports a runtime-neutral validator; no Redis connection, application database, Next request headers or Node-only authentication code is imported by this startup path.

`UPSTASH_REDIS_REST_URL` must be an HTTPS origin with no embedded credentials, path prefix, query, fragment or surrounding whitespace. An optional trailing root slash is normalized. `UPSTASH_REDIS_REST_TOKEN` must be nonempty and contain no whitespace. Errors and startup events contain only the offending variable names, never supplied values or URL-parser causes. Keep these variables server-only.

Production-mode instances reject invalid configuration at startup. Test-mode startup validation also rejects it. Development emits a warning and remains usable with bounded process-local controls. Production-mode build workers that invoke registration need these variables too; supply deployment secrets through the build/runtime environment rather than committing them.

Validation is **presence and syntax validation**, not a Redis connectivity or authorization check. A syntactically valid but expired token, network outage or provider rejection is handled on the bounded request path. Avoiding a startup network probe permits an otherwise configured application instance and public status documents to start during a transient Redis outage. Changes to credentials require a fresh instance; this change does not implement hot configuration reload.

The shared Redis factory applies the same validation when first used outside Next startup, so standalone callers cannot bypass it. SDK transport retries remain disabled, transport abort signals remain two seconds and the SDK limiter timeout remains 2.5 seconds. The outer deadline covers factory creation, the decision promise and result validation.

## Explicit failure policy

| Path or operation                                                        | Production behavior on required Redis failure                                                       |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Sensitive auth IP limiter                                                | Deny before the handler: 503, no-store, `Retry-After: 30`                                           |
| General API, health API and v1 IP limiter                                | Deny before the handler with the same 503 contract                                                  |
| Validated API-key quota                                                  | Deny before domain execution/idempotency replay: typed 503; no invented key quota                   |
| Upload admission quota                                                   | Deny admission through the existing typed 503 boundary                                              |
| Password-failure preflight/accounting                                    | Deny password admission/invalid-attempt completion with the CF-057 retryable response               |
| Cleanup after already successful password admission or verified recovery | Preserve the successful session/reset; cleanup remains best effort and emits its fixed warning      |
| Monthly API usage accounting                                             | Existing best-effort telemetry remains independent of authorization                                 |
| Development rate-limit outage                                            | Bounded local quota; attempts already counted locally cannot reset their quota by causing an outage |

No production limiter silently allows traffic when its backend is unavailable. Normal exhausted quotas remain 429, not infrastructure errors. Auth/API/upload/v1 quotas and namespaces are unchanged. A successful Redis response with `reason: timeout` is rejected because the SDK's timeout path can otherwise report success. Missing, nonfinite or inconsistent decision fields also deny rather than creating misleading quota headers. The SDK's optional built-in analytics is disabled because it logs raw provider errors internally; the application's separate monthly API-key usage accounting remains unchanged. Operators should use the sanitized events below instead of relying on SDK analytics warnings.

Middleware retains request correlation and security headers on 503 responses. Existing response adapters preserve opaque messages, retry hints and no-store caching. If an earlier v1 IP decision succeeded before the key backend failed, its IP metadata can still be present; it does not certify a key decision. The response decorators do not invent key remaining/reset values.

This policy concerns rate-limit controls and the sign-in failure store. Redis notification publishing and desktop exchange-token storage retain their existing feature-specific implementations; CF-058 does not claim to audit every Redis consumer or change their contracts. The public status-host rewrite/document branch retains its existing routing behavior. `/api/health` remains subject to the API limiter, so existing external health monitors can observe a Redis outage even when the database is healthy. Treat this as dependency readiness/uptime, not process-only liveness; an orchestrator needing process liveness should use a separate check rather than restart every instance for a shared dependency outage.

## Deadline and circuit semantics

Each guarded operation has a **three-second outer deadline**. This is a per-operation bound under a functioning event loop, not an end-to-end request latency SLA: a request can traverse multiple controls and database/domain work. SDK transport cancellation remains separate; a timed-out backend operation can complete later and consume quota or write state. The application discards that late decision and does not automatically replay the operation.

An actual failure closes that limiter instance's circuit for 30 seconds. Calls during cooldown are denied immediately in production, or use the existing bounded development fallback, without contacting Redis or extending cooldown. After cooldown, one call probes recovery; concurrent callers do not stampede the provider. A successful allowed **or denied** Redis decision proves backend availability and reopens normal decision traffic. An SDK `cacheBlock` denial does not prove Redis recovery: it remains a safe quota denial, does not emit recovery and leaves another caller able to probe the provider. A failed probe starts another cooldown.

The circuit is local to an instance/limiter, while quota and password-failure state remain shared in Redis. It is not a distributed global circuit or a global request semaphore. Version checks prevent older concurrent successes from reopening a newer outage circuit; old failures cannot overturn a fresh successful recovery probe. Promise handling consumes late rejections so they cannot become unhandled request errors. No late provider error message, raw key, email, caller IP, token or URL is logged.

## Alert signals and operations

Events are structured JSON from Node/Edge-safe console sinks, without a dependency on Next request context or a working Redis connection:

| Event                              | Level and meaning                                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `rate_limit.configuration_invalid` | Production error / development warning; fixed variable-name list and failure policy                           |
| `rate_limit.unavailable`           | Error in production/test, warning in development; static limiter label, categorical reason and retry interval |
| `rate_limit.recovered`             | Info; first successful backend decision after an outage, including a valid quota denial                       |

Failure reasons are `configuration`, `timeout`, `invalid_response` and `provider`. Labels come from an allowlist; arbitrary constructor labels become `other`. Each actual failure/probe emits once; rejected cooldown traffic does not create per-request error spam. Alerts can repeat on failed probes every 30 seconds per limiter instance. Multiple instances can independently report; deduplicate incidents in the log/monitoring system rather than relying on Redis during its own outage. A synchronous logging-sink failure cannot alter an admission/recovery decision or mask a configuration error; alert delivery therefore also needs independent external health monitoring. Recovery-cleanup and monthly-usage callers still follow their distinct best-effort contracts even though backend operations reject on failure.

Recommended operator rules for the existing hosting logs/log drain:

1. Alert on production `rate_limit.configuration_invalid` during a rollout; check variable **names/presence** in the correct deployment environment. Do not paste secret values into a ticket or logs.
2. Alert on sustained production `rate_limit.unavailable` across at least two probe intervals, grouping by application/environment and limiter. Correlate with health/API 503 rates and provider status. Do not page for local development warnings or normal 429s.
3. Resolve when backend recovery events and healthy external requests confirm service recovery. A new instance after a configuration fix has no previous circuit history, so absence of a recovery event alone is not evidence of failure.

For an incident, inspect the reason, verify provider connectivity/credentials outside application logs, fix configuration if necessary, then allow the next probe or restart with corrected configuration. Never disable the guard, enable production local fallback or flush shared Redis to make the alert disappear. Circuit recovery does not reset active quotas or erase password-failure generations.

The code emits alertable signals; **no external log-drain rule, on-call receiver, notification email or pager integration was created**. Operators must connect the rules to their deployment's monitoring before treating alert delivery as configured. No deployment or hosting configuration change was performed.

## Verification

Unit tests exercise real startup registration in both runtime modes with a fetch sentinel, malformed/missing configuration, actual limiter entry points, 503 correlation, SDK fail-open timeouts, never-settling providers, late rejection, malformed decisions, cooldowns, bounded local fallback, concurrent recovery probes, stale-response races and sanitized outage/recovery logging. Existing v1 shared-IP, auth recovery, lifecycle and API error regressions remain applicable.

The opt-in Redis regression uses the actual shared, validated client and guarded sign-in failure store. It creates an isolated random namespace, exercises atomic increments/recovery/expiry/isolation and removes exact test keys. It does not mutate application account records or require a PostgreSQL schema.

```powershell
npm.cmd test -- --pool=threads --maxWorkers=1 --testTimeout=15000 tests/unit/redis-startup.test.ts tests/unit/redis-request-policy.test.ts tests/unit/rate-limit-backend.test.ts tests/unit/rate-limit-resilience.test.ts tests/unit/middleware-rate-limit.test.ts tests/unit/sign-in-protection.test.ts tests/unit/v1-rate-limit-policy.test.ts
$env:CLIENTFLOW_REDIS_TESTS='1'
npm.cmd run test:integration:transactions -- tests/integration/sign-in-failures.test.ts
npm.cmd run typecheck
npm.cmd run typecheck:transactions
```

These tests do not certify deployed alert delivery, multi-region outage behavior, all Redis consumers or production throughput. No migration, dependency update, real-user sign-in, mailbox delivery or production deployment is included.

For resource-constrained local runners that exit before producing a full summary, the same unit inventory can be verified in non-overlapping eight-file batches without changing test configuration:

```powershell
$unitFilePaths = @(rg --files tests/unit -g '*.test.ts' -g '*.test.tsx' | Sort-Object)
for ($unitBatchStart = 0; $unitBatchStart -lt $unitFilePaths.Count; $unitBatchStart += 8) {
  $unitBatchPaths = @($unitFilePaths | Select-Object -Skip $unitBatchStart -First 8)
  & node node_modules/vitest/vitest.mjs run --pool=threads --maxWorkers=1 --testTimeout=15000 @unitBatchPaths
  if ($LASTEXITCODE -ne 0) { throw 'Unit batch failed; inspect its result before continuing.' }
}
```

This changes execution grouping, not assertion coverage. A failed assertion still requires investigation; an incomplete monolithic run is not counted as a pass.

Verification: **3,193 unit tests across 104 files passed in 13 non-overlapping batches**, plus **92 focused policy/auth/API tests**, **38 final configuration/backend checks**, and **4 live Redis integration cases** using the shared validated client and isolated, cleaned-up keys. A monolithic runner exited early without a final summary and is not counted as completed verification; a fresh complete inventory was then verified in batches. Project test configuration was unchanged. Application, desktop and transaction/performance typechecks, changed-source ESLint, formatting and whitespace checks passed. No migration, package update, real-user authentication, mailbox delivery, production build, hosted load test, deployment or external alert delivery was performed.
