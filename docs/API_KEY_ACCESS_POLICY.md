# API-key access policy (CF-021)

## Interactive key issuance (PO-004)

`/admin/api-keys` is the platform-wide review/revocation screen. Issuance remains
in `/settings/api-keys` for an organization Owner/Admin with an active workspace
and subscription/plan access to settings. Platform-admin sessions are deliberately
denied workspace requests, including key creation; do not bypass this boundary
or promote an organization account to work around it.

The admin screen explains these requirements and provides an explicit sign-out
and account-switch action. It uses the shared session/cache transition and a
fresh document navigation to `/auth/sign-in?redirectTo=%2Fsettings%2Fapi-keys`.
The operator then authenticates as the appropriate organization account and
selects the intended workspace before creating a key. A canceled subscription
still requires legitimate billing recovery. Switching accounts does not change
organization memberships, roles or subscriptions.

For status monitoring, create a dedicated key in an eligible organization and
copy the raw value shown once into the deployment's `STATUS_MONITORING_API_KEY`.
The generated value already includes `cf_`; do not add another prefix or `Bearer`.
Use component auth header `X-API-Key` and auth-value environment variable
`STATUS_MONITORING_API_KEY`, then redeploy. These keys grant organization API
access and are not scoped to a monitoring-only endpoint. Organization eligibility,
subscription access, IP policy, expiration and revocation continue to apply.

## Machine request boundary

`authenticateApiKeyRequest` is the shared boundary for `/api/v1` and the API-key
branch of `requireSessionOrApiKeyAuth`. `validateApiKey` only validates the hashed
credential; it does not authorize organization access or record accepted usage.
New API-key routes must use the request boundary before resource reads, mutation
helpers, quotas or idempotency replay.

The request boundary performs these checks in order:

1. Require a nonempty `X-API-Key` header and validate its SHA-256 hash, revocation
   state and expiration. Expiration at the current instant is expired. Opaque
   credentials over 1,024 characters are rejected before database lookup; generated
   keys are much shorter. Raw keys are not passed to rate/usage counters.
2. Resolve the key's organization, requiring `is_active = true`, `status = active`
   and no soft deletion. The organization ID comes only from the validated key,
   never from a body, query parameter, session or selected-workspace cookie.
3. Enforce that organization's IP allowlist against the request headers. Missing
   IPs are denied when a list is configured. Empty/null lists retain unrestricted
   IP access. Malformed IPv4 octets and CIDR prefixes cannot partially parse into
   a valid address/range. Matching remains IPv4/dotted IPv4-mapped IPv6; native
   IPv6 allowlist support is outside this change.
4. Require an accessible current subscription and joined plan. The selected
   subscription must belong to the pointer's organization as well as match its
   subscription ID; a foreign or missing subscription/plan cannot provide access.
5. Apply the per-key rate limit. Only admitted requests then schedule best-effort
   `lastUsedAt` and monthly request-usage updates. Domain validation failures after
   admission still count as requests. Middleware may rate-limit denied traffic
   independently; these counters are not entity-creation quota reservations.

The credential-independent `assertOrganizationApiAccess` can be reused by other
credential boundaries with a trusted organization ID. It does not resolve a human
session or infer which organization a caller intended.

## Subscription and billing recovery

Browser subscription context and machine access share the same organization
loader and calculation. `active` subscriptions have access. A `free` soft trial
must have a valid future deadline; a missing/non-finite deadline or the exact
expiration instant denies access. Non-free trial access remains based on provider
status, including an old/null local deadline, matching the existing paid-plan
policy. This change does not invent a paid grace period or replace provider-event
reconciliation. Retiring a plan does not automatically cancel existing subscriptions.

Missing, unpaid, past-due, canceled, incomplete, paused and unknown subscription
states are denied on **all** machine endpoints, including invoice reads. There is
no API-key billing-recovery bypass and no read-only exception. Billing recovery
uses the authenticated interactive application/plan-selection flow and provider
billing webhooks; this change does not certify every browser recovery route.
No additional SSO/email-verification/MFA interaction is imposed on organization
machine credentials. API-key scopes, plan-specific API entitlements and changes
to the key creator's personal membership/account are separate policies.

Before deploying, review legacy free trials without deadlines. For example, this
read-only query counts the null-deadline case:

```sql
SELECT count(*)
FROM subscriptions s JOIN plans p ON p.id = s.plan_id
WHERE s.status = 'trialing' AND p.code = 'free' AND s.trial_ends_at IS NULL;
```

Review those records deliberately; the fix does not repair dates or change billing
records automatically. The shared browser calculation now denies these malformed
free trials too.

## Response and trust contract

- Invalid/revoked/expired credentials: HTTP 401. A supplied invalid or empty key
  never falls back to a browser cookie; v1 never uses cookie authentication.
- Unavailable organization: HTTP 403 `ORGANIZATION_ACCESS_DENIED`.
- Blocked IP: HTTP 403. Subscription access unavailable: HTTP 402
  `SUBSCRIPTION_ACCESS_REQUIRED`, without exposing plan/status details.
- Rate limit exhausted: HTTP 429. Rate infrastructure unavailable: HTTP 503 with
  a short retry hint. Database failures deny the operation rather than accepting
  an unchecked credential.

IP extraction retains the existing `x-real-ip`/first `x-forwarded-for` contract.
The deployment must overwrite/sanitize those headers at a trusted ingress and
prevent direct untrusted access to the application server. Merely calling the IP
matcher does not establish proxy-header authenticity; no hosting trust-boundary
configuration was changed or verified here.

Checks use current database state per request, without a cross-request eligibility
cache. They are not locks spanning the subsequent business operation: revocation,
suspension or billing changes can race an already authorized in-flight request.
Last-used and monthly usage are best effort, not an atomic audit trail. Current
subscription reference checks protect reads but add no durable relationship FK.

No migration or dependency installation is needed. No live keys, subscriptions,
organizations, IP policies or proxy configuration were modified. Tests exercise
actual guards, route handlers, query generation and policy with mocked database,
identity and rate/accounting execution. They do not prove deployed proxy behavior,
real billing-provider reconciliation or live transaction/concurrency semantics.

## CF-056: layered quota and response metadata

Public v1 traffic now uses a separate 10,000/minute pre-authentication IP safety
ceiling instead of the general 120/minute browser bucket. Validated and authorized
keys retain their independent 1,000/minute quotas. Other API surfaces retain their
existing IP policy. All current v1 handlers emit current quota metadata, including
validation errors and idempotency replays; key-quota errors carry Retry-After.
See [API rate limits](API_RATE_LIMITS.md) for the exact layers, reset units,
shared-IP limits, fail-closed outages and deterministic concurrent-burst tests.
