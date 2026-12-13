# Sign-in protection (CF-057)

Implemented 2026-12-05. No SQL migration or dependency change is required.

## Policy

Password sign-in now separates **all-attempt abuse limiting** from **failed-credential state**. The existing middleware auth IP limiter (10 requests per 10 seconds) and Better Auth's own endpoint limits remain in place. Successful sign-ins can still encounter those independent abuse controls; they no longer consume a five-failure allowance.

The email counter increments only when `/sign-in/email` completes with Better Auth's typed `INVALID_EMAIL_OR_PASSWORD` error. Missing accounts and wrong passwords use the same behavior. Input validation, suspended-account/IP/session-policy denial, email-verification requirements, CAPTCHA errors, provider failures and MFA errors do not masquerade as wrong-password failures.

After five completed failures in a fixed 15-minute window, subsequent password attempts require step-up:

- With both Turnstile secret and public site key configured, a valid one-use challenge permits another password check. The password, account/session policy and MFA must still pass. A solved challenge alone never authenticates anyone.
- Without a usable challenge configuration, password sign-in returns `SIGN_IN_RECOVERY_REQUIRED`. The owner can use the existing email-code sign-in or verified password-reset flow, or wait for expiry. This deliberately protects the password endpoint while keeping verified recovery available; it does not silently disable protection when CAPTCHA is absent.

Knowing an email can trigger step-up, but does not disable email ownership recovery or revoke an existing session. Repeated blocked requests do not extend the window. Challenge-authorized failures increment the same counter without extending its original failure window. Successful password admission clears password failures, including admission that subsequently requires MFA; the MFA plugin still withholds the final session. Successful email-code sign-in and verified password reset also clear state. Merely requesting a recovery email or supplying an invalid code/reset token does not clear it.

This is adaptive protection after completed credential failures, not a distributed semaphore. Requests admitted concurrently before the threshold may complete; their failures are counted atomically, and subsequent admission observes the threshold. Existing IP/endpoint abuse controls bound other traffic. It is not a promise of exactly five in-flight password evaluations or protection against unlimited distributed load/challenge-solving attackers.

## Hooks and transport

The production before hook preserves the authoritative account guard, password policy and existing sign-up/reset-request Turnstile gates, then reads failure state. The after hook classifies the actual credential outcome. Request-local admission metadata retains its generation through Better Auth dispatch, including context updates and direct server API calls. A successful password-reset callback uses the verified user returned by Better Auth, never an unverified submitted email. The reset policy now validates Better Auth's `newPassword` field.

At step-up, HTTP 429 has `SIGN_IN_CHALLENGE_REQUIRED` or `SIGN_IN_RECOVERY_REQUIRED`, `Retry-After` in rounded-up seconds, and no-store caching. The sign-in page preserves entered credentials, shows a challenge when requested for that email, sends the token in `x-turnstile-token`, and resets consumed tokens on each attempt. Challenge state does not prevent switching to another email. The existing email-code and reset links remain available. The repository preserves the server error code for the UI and retains MFA/navigation behavior.

Preflight Redis errors fail closed with HTTP 503 and a 30-second retry hint before password evaluation. Failure-accounting errors also deny the already-invalid sign-in with HTTP 503; the hook uses an explicit Response for HTTP dispatch because the installed Better Auth 1.7 retains the original endpoint status when an after hook throws APIError. Programmatic API callers receive an APIError. The store opens a 30-second process-local circuit after a Redis/error-state failure; blocked reads do not perpetually extend that circuit.

Cleanup after an already successful login or verified recovery is best effort: a Redis cleanup outage must not return an error beside an issued valid session or claim that a completed password reset failed. It emits only a fixed event name, without email, token, key or provider details. State can require step-up until cleared or expired. Email-code and password-reset authentication/authorization still come from Better Auth and existing account/session guards.

## Shared state and recovery races

`server/auth/sign-in-failures.ts` defines an atomic Redis Lua operation and a development memory implementation. Production/test runtime uses the existing configured Upstash connection, without a production local fallback. Development uses a bounded process-local store with the same failure/generation/window semantics; it does not certify multi-server protection.

Keys use `auth:signin:failures:v1:<SHA-256 of canonical email>`, not raw email addresses. Canonicalization trims and lowercases; no provider-specific alias rewriting is performed. Sign-in rejects email identifiers above 320 characters before evaluating credentials, so an oversized identifier cannot bypass the failure guard. Hashing is pseudonymization, not encryption against guessing known addresses. The Redis hash stores count and an opaque generation, with an expiry. Reads do not extend it; the first failure starts the failure window. Counts are bounded, and development storage refuses new entries at capacity instead of evicting active protection.

Recovery atomically clears count and rotates generation. Failures or success-clears carrying a generation from before recovery cannot overwrite new state. This prevents a delayed invalid request from immediately restoring a cleared failure count, and prevents a stale successful request from deleting later failures. Verified OTP/password-reset recovery intentionally clears the current generation. Expired generations cannot be resurrected by late completions.

The former `rl:signin:email` all-attempt limiter is removed. Its existing Redis keys may expire under their existing TTLs; no flush, migration or application-key deletion is performed. Other auth, browser, API-key and v1 IP rate policies retain their own namespaces and settings.

## Rollout

Deploy the auth hooks, sign-in transport and challenge UI together. CAPTCHA step-up requires the public site key in the frontend build and the matching secret in the server environment. Otherwise the recovery-required branch applies. Older frontend bundles still have the existing email-code/reset links but cannot render the new adaptive challenge until refreshed. Retire old server instances before treating the former all-attempt email policy as removed everywhere; do not flush shared Redis to compensate for mixed versions. No deployment or environment changes were performed as part of this task.

## Verification

Real Better Auth handlers with the memory adapter exercise repeated successful logins, invalid/nonexistent accounts, distributed and concurrent failures, challenge admission, actual client-SDK header transport, MFA, OTP recovery, password reset, policy/validation failures, expiry and Redis failure modes. UI and repository tests cover challenge display, retained input, token refresh, error-code propagation and navigation. Existing lifecycle, IP, MFA and email privacy suites provide regressions. Configuration tests invoke the actual exported auth hook wiring and verified-reset callback with controlled dependencies.

An opt-in integration suite executes the Lua script against the configured Redis service under an isolated random `cf057-test:<uuid>` namespace. It verifies two store instances, simultaneous increments, stale failure/clear races, TTL behavior and canonical identifier isolation. Exact test keys are removed in teardown; it does not use application account records or PostgreSQL fixtures.

```powershell
npm.cmd test -- --pool=threads --maxWorkers=1 --testTimeout=15000 tests/unit/sign-in-protection.test.ts tests/unit/sign-in-navigation.test.tsx tests/unit/sign-in-transport.test.ts tests/unit/auth-email-logging.test.ts
$env:CLIENTFLOW_REDIS_TESTS='1'
npm.cmd run test:integration:transactions -- tests/integration/sign-in-failures.test.ts
npm.cmd run typecheck
npm.cmd run typecheck:transactions
```

Redis tests require the existing Upstash environment variables and are skipped without the explicit flag. Their config reuses the integration runner; these tests do not require `CLIENTFLOW_TRANSACTION_TESTS` or create database schemas. No production deployment, real-user authentication, mailbox delivery, hosted load test or infrastructure trust audit is claimed.

Verification: **3,153 unit tests across 101 files passed**, plus **41 final focused tests** and **4 live Redis integration cases**. Earlier focused lifecycle/IP/MFA checks passed 69 cases. The initial full run passed 3,149 tests across 100 files but reported a worker-startup timeout for webhook-validation-controls.test.tsx; that file passed all 4 tests on a clean focused retry. No project test configuration was changed. Application, desktop and transaction/performance typechecks passed. Changed-source ESLint has zero errors/warnings; formatting and whitespace checks passed. Better Auth HTTP/client/direct-server behavior and recovery use controlled identity/database/provider fixtures; the atomic Lua integration tests used the configured Redis service under isolated, cleaned-up test keys. No real-user sign-in, mailbox delivery, production build, deployment, migration or dependency update was performed.

## CF-058: shared Redis availability guard

Startup now validates required Redis configuration in Node/Edge instances. Rate decisions and the sign-in failure store share a three-second operation deadline, production fail-closed circuit with single recovery probes, and sanitized outage/recovery events. Existing quota and verified-recovery policies remain unchanged. See [Redis resilience](REDIS_RESILIENCE.md) for per-operation versus request budgets, local fallback, alert wiring and rollout details.
