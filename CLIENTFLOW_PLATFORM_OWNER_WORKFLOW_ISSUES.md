# ClientFlow platform-owner workflow review

Review date: December 14–15, 2026. Baseline commit: `e46ea1372a8a945bc062b7acff8c17081e9ddc5c`.

This is a findings report, not an implementation or production-readiness sign-off. Findings include browser reproductions, read-only account/database checks, and source review. A successful page load does not establish that every mutation, provider integration, or permission combination works.

| Classification                         | Count |
| -------------------------------------- | ----: |
| P1 security/production risks           |     7 |
| P2 workflow, operational and UI issues |    16 |
| Account/configuration blockers         |     2 |
| Total findings                         |    25 |

## Account and environment findings

The supplied credentials successfully authenticated against the database configured by the local application's `.env`. A separate read-only database check confirmed:

- Exactly one matching account; verified email, not suspended or deleted.
- `is_platform_admin = false` and an active organization membership with role `owner`.
- An active organization whose current subscription is `canceled`.
- One other active platform-admin account exists. Its identity and credentials are intentionally omitted.

The configured database currently disagrees with the recollection that this login was a platform admin. This review does **not** establish when or why that happened, or whether Vercel uses the same database/branch. No role or subscription was changed. Local account role/status evidence is in `test-results/platform-owner-review/account-evidence.json` without account identifiers or credentials.

Real-account browser checks observed successful sign-in followed by `/plans`; an admin API returned `403 Forbidden`, and `/api/api-keys` returned `402 SUBSCRIPTION_ACCESS_REQUIRED`. These denials enforce the existing access policy; they are not evidence of broken authentication.

Following approval to use the recommended approach, admin UI testing uses a separate local PostgreSQL database, synthetic accounts, and an isolated source snapshot. The snapshot source hash is `82f707aa86587a81430535889ecbc059adfc824e83d57dea916c5f25f9b07038`, matching the repository's application sources at review time. No production database or provider credentials are passed to that fixture. Disposable-database migrations use `npm run db:migrate`.

Passwords, session cookies, storage state, raw API keys, connection strings, and actual account email addresses are omitted from this report. Browser traces and video were not enabled. No real billing operations, organization changes, email sends, or API-key creation were performed.

## How to read the findings

- **P1:** address before exposing the affected workflow to real users.
- **P2:** functional, operational, accessibility, or usability issue to fix before calling the workflow complete.
- **Configuration blocker:** an observed deployment/account state; resolve deliberately rather than weakening authorization.
- **Browser:** reproduced using the local UI or a browser request.
- **Source:** established from the identified implementation; destructive/provider-side reproduction was deliberately avoided.

Identifiers below belong to this review (`PO-*`); they do not replace or imply completion of the existing `CF-*` issue register.

## Remediation progress

| Issue  | Status                                      | Notes                                                                                                                                                                                |
| ------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PO-001 | Partially repaired — deployment/MFA pending | Existing admin retained; seeded password rotated natively and audited, with zero active sessions verified. Production account-security deployment and private MFA enrollment remain. |
| PO-002 | Resolved — verified December 15, 2026       | Current Professional subscription and matching Stripe test subscription are active. Historical canceled trial was not altered. Owner key creation remains a separate user step.      |
| PO-003 | Completed — December 15, 2026               | Safe native POST fallback and pre-hydration protection cover sign-in, sign-up and password reset; 39 focused unit tests and three browser tests passed.                              |
| PO-004 | Completed — December 15, 2026               | Admin guidance, explicit account-switch handoff and monitoring-key instructions; 270 focused checks and one browser flow passed.                                                     |
| PO-005 | Completed — December 15, 2026               | Correct current-plan selection, dialog reset and server eligibility/concurrency checks; 10 unit tests, 11 database tests and one browser flow passed.                                |
| PO-006 | Completed — December 15, 2026               | Required billing reasons and before/after state persist atomically with plan/trial changes; 26 unit tests and 27 database checks passed.                                             |
| PO-007 | Completed — December 15, 2026               | Stripe-backed cancellation/resume, scheduled state in billing and guarded local audit persistence; provider-fixture and browser verification passed.                                 |
| PO-008 | Completed — December 15, 2026               | Shared USD/current-subscription revenue calculation across dashboard, billing, analytics and platform rollover; database and browser consistency verified.                           |
| PO-009 | Completed — December 15, 2026               | Shared controls display resolver errors with accessible descriptions; admin dialogs provide focusable summaries, including nested and maintenance errors.                            |
| PO-010 | Completed — December 15, 2026               | Schema-aware empty numeric values, preserved explicit zero and string-based refund amounts; unit, persistence and browser checks passed.                                             |
| PO-011 | Completed — December 15, 2026               | Icon action names, named collapsed navigation, current-page markers and keyboard-accessible sidebar state; unit/axe and browser checks passed.                                       |
| PO-012 | Completed — December 15, 2026               | Responsive mobile drawer, full-width content, wrapped detail tabs and mobile headers; keyboard, geometry and desktop regression checks passed.                                       |
| PO-013 | Completed — December 15, 2026               | Separate selection/sort headers, exposed sort state and explicit URL direction; SSR, keyboard and real server-order checks passed.                                                   |
| PO-014 | Completed — December 15, 2026               | Target-specific confirmations, safe initial focus, pending locks and failure/retry handling for key, webhook and billing actions; unit/browser checks passed.                        |
| PO-015 | Completed — December 15, 2026               | Combined platform/workspace audit feed and safe filtered CSV, reviewed details and atomic status-component audit writes; database/UI/browser checks passed.                          |
| PO-016 | Completed — December 15, 2026               | Approved HTTP origins, fixed destination-bound monitoring credential, DNS-pinned public transport and explicit local-only development support; unit/database/browser checks passed.  |
| PO-017 | Completed — December 15, 2026               | Explicit detail DTO and query allowlists exclude SSO/operational secrets from HTML/Flight; logo presence replaces raw URLs; database/browser checks passed.                          |
| PO-018 | Completed — December 15, 2026               | Dedicated own-account security, required session-bound MFA, native reset protections, recovery and independent page/API/action enforcement; database/unit/browser checks passed.     |
| PO-019 | Completed — December 15, 2026               | Read-only component diagnostics show bounded history, safe error categories, target status/latency, credential presence and state rules; database/unit/browser checks passed.        |
| PO-020 | Completed — December 15, 2026               | Explicit recovery eligibility, repeat-trial denial, atomic first-trial creation and honest checkout/billing actions; unit/database/browser checks passed.                            |
| PO-021 | Completed — December 15, 2026               | Explicit create/promote operator workflow, strong stdin-only secrets, no-contact dry run, target/runtime guards and atomic audited writes; unit/real-CLI/database tests passed.      |
| PO-022 | Completed — December 15, 2026               | Stable UTC initial timestamps, shared post-hydration clock and expiry/SLA labels; unit boundary checks and isolated Chromium regression passed.                                      |
| PO-023 | Completed — December 15, 2026               | Account identity and shared safe sign-out on recovery, onboarding and authenticated access-denied screens; unit and synthetic Chromium switching checks passed.                      |
| PO-024 | Completed — December 15, 2026               | Lazy organization tabs and independent bounded SQL pagination/search/sort; incident sections page separately with bounded component summaries; database/unit/browser checks passed.  |
| PO-025 | Completed — December 15, 2026               | Shared catalog choices include custom/retired plans; code filters run before organization counts/pages while active-only assignment retains database IDs; regression checks passed.  |

Current remediation count: **24 completed/resolved, 1 open**. PO-002's current subscription configuration was reverified as resolved on December 15; PO-001's password repair is complete and remains open for deployment and private administrator MFA setup. Classification counts at the top describe the original review findings.

## Findings

### PO-001 — Supplied account does not have platform-admin access

**Configuration blocker · Browser and read-only database verification.**

Sign in with the supplied account and open an admin route. Its database flag is false; the admin guard denies access and the UI redirects through the workspace/subscription flow. Organization `owner` is a different role from platform administrator.

**Expected resolution:** identify the intended existing platform-admin identity and confirm the intended database/Neon branch against deployment configuration. If a role repair is warranted, perform it as a separately approved, audited operation. Do not automatically promote an organization owner to bypass the guard.

**References:** `server/auth/session-policy.ts`, `server/auth/admin-guard.ts`, `app/admin/layout.tsx`.

**Operational verification — December 15, 2026; still open:** the operator confirmed Production uses the inspected local Neon target. The personal account remains a verified, eligible organization Owner with its platform-admin flag false. The separate existing administrator matches the legacy seed identity, predates this account, has no MFA and had no active sessions. A private hash comparison confirmed that administrator still uses the legacy seeded default password; no credential material was displayed or changed. No target role-change audit history was found, so this verification cannot establish whether the personal account held platform privileges in the past. The operator elected to retain the existing administrator rather than provision another account.

Public GitHub `main` and the inspected Production deployment record still reference baseline `e46ea1372a8a945bc062b7acff8c17081e9ddc5c`; the new account-security source is absent from that branch and the live `/account/security` route returns 404. The hardened workflow changes remain in the local working tree. GitHub CLI authentication returned 401, and no authenticated Vercel connection/project link was available. Permanent completion requires deploying the reviewed changes, enrolling/verifying MFA and backup-code recovery, and confirming authenticated access while preserving ordinary Owner denial; the retained admin's password was subsequently repaired as recorded below. The personal Owner's role and the existing administrator's ID were not changed. [Repair sequence](docs/PLATFORM_ACCESS_REPAIR.md) records the verified facts, recovery-address limitation and acceptance checks. No speculative role promotion or password disclosure was performed.

**Password repair completed — December 15, 2026:** following explicit approval of the production operation, the operator entered a new strong password into a masked local dialog. A one-off private helper authenticated the existing administrator through the production native authentication API, confirmed its user/session identity, changed only its password with other-session revocation, signed out its own session, and recorded `rotate_legacy_admin_password` in platform audit history. The existing account ID, email and role were retained. The password was transferred through a local stdin pipe, never a command argument, chat message or persisted credential file. Nine synthetic helper checks covered successful rotation, identity/session mismatch, MFA gating, native failure, sign-out failure and target restrictions before execution. Subsequent read-only verification confirmed the default no longer matches and the admin has zero active sessions. The personal Owner and active Professional subscription were unchanged. MFA remains unenrolled and Production's new security route remains undeployed, so PO-001 is deliberately still open.

### PO-002 — The current organization subscription blocks API-key settings

**Configuration blocker · Browser and read-only database verification.**

The account owns its organization, but the current subscription is canceled. Visiting `/settings/api-keys` leads to `/plans`; requesting `/api/api-keys` returns `402 SUBSCRIPTION_ACCESS_REQUIRED`.

**Expected resolution:** restore a legitimate subscription/plan that allows settings and API usage, or use a separate eligible monitoring organization. Preserve the subscription guard. Being an organization owner alone does not override subscription access.

**References:** `server/auth/session-policy.ts`, `server/subscription/access.ts`, `app/api/api-keys/route.ts`, `config/plan-limits.ts`.

**Configuration resolution verified — December 15, 2026:** a fresh read-only audit found that the canceled free subscription is historical. The workspace now points to an active Professional subscription created December 14, with active Owner membership and completed onboarding. No SSO/IP/session-timeout policy was found to block settings. A read-only Stripe retrieval confirmed the linked subscription is active, its customer matches and cancellation is disabled in test mode. The operator confirmed Production uses the same Neon host/database and Stripe test mode; authenticated Vercel environment access and the exact Production Stripe account/key were unavailable for independent comparison. No current/historical subscription or provider state was modified by this verification, and no charge was made.

The original canceled-subscription configuration blocker is resolved. Real authenticated settings navigation and one-time monitoring-key creation remain acceptance/user steps, not evidence of a subscription requiring another repair. There are zero active keys for the owner workspace, and the local monitoring value matches no registered key; Production's value was not inspected. Generate a dedicated key through the existing Owner workflow after deployment, set the complete raw value in the intended deployment environment and verify the nested probe result. These are deliberately not claimed completed by the configuration audit. See [the operational repair sequence](docs/PLATFORM_ACCESS_REPAIR.md).

### PO-003 — Sign-in can put credentials in a GET query string

**P1 · Browser reproduced with synthetic input only.**

The sign-in form has an `onSubmit` handler but no safe native submission method/action. Submit before hydration, with JavaScript disabled, or after the client bundle fails: the browser's default is GET to the current page, including the named email/password inputs in the query string. The synthetic browser run also encountered this during initial JavaScript loading.

This can expose credentials through history, request logs, monitoring, and copied URLs. The controlled no-JavaScript reproduction intercepted and aborted the request before transmitting its synthetic marker; `nojs-evidence.json` records only method/path and booleans for query-field presence.

**Fix direction:** make native submission safe and gate client-dependent submission until ready. Add meaningful delayed-hydration and JavaScript-disabled regression coverage. Do not rely solely on preventing submission after React attaches.

**Reference:** `app/auth/sign-in/index.tsx:199`.

**Remediation — December 15, 2026:** native forms now explicitly POST to `/auth/sign-in/fallback`, which discards the body without reading, logging, forwarding or authenticating it and returns a fixed, non-cacheable 303 redirect. Credential entry/submission remains disabled until React Hook Form's client subscription is ready. The same protection covers the matching password forms in sign-up and reset-password. A JavaScript-required notice is rendered outside streamed client page content for these three routes, so it remains visible without JavaScript. Hydrated forms continue using their existing authentication, MFA and bot-challenge handlers.

Regression coverage: `tests/unit/auth-native-submission.test.tsx`, `tests/unit/auth-native-fallback.test.ts`, and `tests/critical/auth-native.spec.ts`. The focused unit run includes existing sign-in navigation/challenge/MFA tests, transport tests, CSP nonce tests and provider SSR/composition tests: **39 passed across seven suites**. Application/test TypeScript checks and focused ESLint/Prettier checks passed. The final isolated Chromium run passed **three browser tests in 47.3 seconds**: real sign-in/tenant isolation/sign-out/session revocation; JavaScript-disabled protection and forced native POST handling for all three password forms; and delayed-script readiness. Initial fixture/streaming failures were investigated before rerunning against a fresh, warmed isolated instance. No application files were changed during that final browser run. This fix requires no production database migration or account-role change.

### PO-004 — The platform-admin API Keys screen has no key-creation path or guidance

**P2 · Browser and source review; product workflow gap.**

`/admin/api-keys` lists cross-organization keys and provides revoke/delete actions, but has no creation control, monitoring-key setup flow, or explanation that issuance belongs to an eligible organization's settings. Platform admins are separately denied workspace access, so “log in as platform owner and create a key” cannot be completed through this UI.

**Fix direction:** choose and document the intended issuance policy. Either guide operators to a separate organization Owner/Admin account, or implement an explicitly authorized, audited admin issuance flow tied to an eligible organization. Do not silently weaken the platform/workspace separation.

**References:** `app/admin/api-keys/index.tsx`, `components/admin/api-keys/ApiKeysTable.tsx`, `server/api-keys.ts`, `server/auth/session-policy.ts`.

**Remediation — December 15, 2026:** adopted the existing organization-scoped issuance policy rather than adding privileged platform issuance. `/admin/api-keys` now explains eligibility and the separate organization Owner/Admin role, links to organization/billing review, and provides an explicit “Sign out and switch account” action. The action uses the shared session/cache-retirement helper and fresh navigation to sign-in with `/settings/api-keys` as the fixed return destination. Errors are generic and retryable; the action remains disabled during a successful handoff. A collapsible guide explains dedicated monitoring keys, organization API access, the complete generated `cf_` value, `STATUS_MONITORING_API_KEY`, `X-API-Key`, redeployment and IP/subscription eligibility. The access-policy document and legacy generator's misleading issuance instructions were corrected.

Validation: **270 checks across five focused unit suites passed**, covering the guide's empty-list visibility, pending/failure/retry states, shared logout boundary, existing platform/workspace role separation and API-key organization/subscription policy. The repository-wide sign-out scan initially timed out on the workspace drive; the same checks passed in the NTFS snapshot without increasing its timeout. Application/test TypeScript checks, focused ESLint, formatting and diff checks passed. A real isolated Chromium flow passed in **52.6 seconds**, checking platform workspace denial, session retirement, preserved return destination, organization Owner identity and access to the key-creation screen. A separate fixture read verified that the organization key list returns HTTP 200. The fixture supplied empty Redis usage metadata only; SQL, sessions and authorization used the real application paths. No API key was created, no real account/configuration was changed, and no production migration is required.

### PO-005 — Change-plan dialog receives an organization ID as the selected plan

**P2 · Source and browser dialog confirmed.**

`BillingRowActions` passes `subscription.organizationId` as `currentPlanId`. The dialog uses it as `newPlanId`, although its options contain plan IDs. The visible combobox was blank in the browser even though the subscription has a valid plan. Submitting a reason without deliberately selecting a plan can send an organization ID as the target plan; the review did not submit a valid billing mutation.

**Fix direction:** include the real `planId` in the billing row DTO; initialize the select with it and validate that the target plan exists and is eligible on the server.

**References:** `components/admin/billing/BillingRowActions.tsx:90`, `components/admin/billing/ChangePlanDialog.tsx`, `server/admin/billing.ts`.

**Remediation — completed December 15, 2026:** the billing DTO now carries the subscription's actual `planId`, and the row passes it to the dialog. Opening the dialog resets the selected plan and reason; a retired current plan remains visible. Submission requires a different active plan. The server rejects missing subscriptions, missing/inactive targets and unchanged plans, and its guarded update rejects historical subscriptions or a plan changed since it was read. Target eligibility is checked again inside the update. Expected failures return clear messages; unexpected failures return a generic message and emit a diagnostic. Only successful changes revalidate billing and reach the existing audit call.

Validation: **10 focused unit tests, 11 real PostgreSQL tests and one isolated Chromium flow passed**. Database checks cover invalid targets without subscription/audit changes, historical subscriptions, concurrent plan changes, targets retired between validation and update, valid changes and migration from a retired current plan. The browser checked the real plan selection, disabled unchanged-plan submission and cancel/reopen behavior. Application/test TypeScript checks, focused ESLint, formatting and diff checks passed. No real account, subscription or provider was changed; no production migration is required. This remains the existing manual entitlement override and does not call Stripe. Reason persistence and broader audit behavior remain PO-006/PO-015; Stripe cancellation/resume remains PO-007.

### PO-006 — Required billing-operation reasons are discarded

**P2 · Source confirmed.**

Extend-trial and change-plan schemas require a reason, and their dialogs collect it. The actions pass only subscription ID, days/plan ID, and actor ID to the services. The reason never reaches the mutation or its audit snapshot.

**Fix direction:** carry the validated reason through the service and persist it with before/after state in the platform audit record. Verify this with an isolated database test.

**References:** `schemas/admin/billing.ts`, `server/actions/admin/billing.ts:31`, `server/actions/admin/billing.ts:43`, `server/admin/billing.ts`.

**Remediation — completed December 15, 2026:** change-plan and extend-trial actions now pass the validated reason and authenticated actor to their services. The shared reason schema trims surrounding whitespace and rejects blank, short or oversized reasons; services enforce the reason requirement too. Each operation records the reason in `platform_admin_actions.reason`, the actor and organization, and before/after plan IDs or trial dates. Existing `newPlanId` and `newTrialEnd` snapshot fields remain available. A single PostgreSQL data-modifying CTE commits the subscription mutation and its audit insert together; an audit failure rolls back the mutation. Guarded trial updates reject stale/historical subscriptions so recorded dates match the change applied. Expected errors return actionable messages, unexpected failures remain private, and failed operations do not revalidate billing as successful.

Validation: **26 focused unit tests and 27 real PostgreSQL checks passed**, including reason forwarding, trimming and validation, authorization, accurate plan/trial snapshots, null/expired/future trial dates, audit-insert rollback for both operations, concurrent updates, invalid extension lengths and existing PO-005 eligibility checks. Application/test TypeScript checks, focused ESLint, formatting and diff checks passed. All database tests used synthetic local data; no production data or providers were changed. No migration is required because the existing audit table already contains the necessary columns. The dialogs' existing reason inputs remain in place; no new browser flow was introduced. PO-007 provider cancellation and PO-015 audit UI/broader audit coverage remain open.

### PO-007 — Admin cancellation changes local state without changing Stripe

**P1 · Source confirmed; real subscription cancellation not executed.**

The “Cancel at period end” action calls `setCancelAtPeriodEnd`, which updates the local subscription flag and logs an action without updating a provider-backed Stripe subscription. The success message implies cancellation has been arranged. The row offers no corresponding resume control and does not expose the flag in its DTO.

**Impact:** an operator can believe renewal was canceled while Stripe continues billing. Provider webhook reconciliation can also conflict with this local-only flag.

**Fix direction:** distinguish local/manual subscriptions from provider-backed subscriptions. Use the provider-aware billing command with idempotency/reconciliation, show authoritative pending/current cancellation status, and provide an appropriate reversal flow.

**References:** `components/admin/billing/BillingRowActions.tsx`, `server/actions/admin/billing.ts:47`, `server/admin/billing.ts:234`.

**Remediation — completed December 15, 2026:** billing rows now include the cancellation flag and Stripe subscription ID. Running provider-backed subscriptions offer cancellation or resume according to the flag, scheduled cancellations are visible, and the date column reads “Period end.” The command checks the current subscription pointer, local/provider running status, Stripe customer identity and organization metadata before updating `cancel_at_period_end`. Stripe calls use the existing circuit breaker and an idempotency key for SDK retries. A matching local flag does not skip provider reconciliation, repairing the previous local-only behavior; an already matching provider state avoids an unnecessary provider update. Unlinked subscriptions and missing Stripe configuration return explicit errors instead of claiming provider cancellation.

After provider confirmation, the local flag and before/after platform audit record commit atomically with guards against changed subscription state or current-pointer replacement. Expected failures return safe messages; provider errors remain private. If Stripe succeeds but local persistence fails, the command explicitly reports partial completion and directs the operator to reconcile instead of reporting success. Stripe and PostgreSQL are separate systems: this is not a distributed transaction. Existing provider webhooks remain the reconciliation path; retrying the same command retrieves provider state before deciding whether another provider mutation is needed. The billing diagnostic sources are registered so errors retain their reviewed event names without exposing exception details. A fully canceled subscription is not resumed by this action. See [Stripe cancellation semantics](https://docs.stripe.com/billing/subscriptions/cancel).

Validation: **38 focused unit tests, 43 database checks and 15 diagnostic/privacy tests passed**. The database suite uses real disposable PostgreSQL with only the Stripe boundary mocked, covering cancellation, resume, legacy local flags, provider-already-matching state, retrieve/update failures, invalid targets, provider identity/state mismatch, audit rollback and a subscription ending during the provider request. A real isolated Chromium check verified the scheduled-state label, resume tooltip, absence of the cancellation control for that row, and “Period end” heading. Application/test TypeScript checks, focused ESLint, formatting and diff checks passed. No live provider calls or real subscription changes were performed; no migration is required. PO-014 confirmation controls and PO-015 broader audit UI coverage remain open.

### PO-008 — Dashboard and billing report different MRR for the same subscriptions

**P2 · Browser reproduced with synthetic annual and monthly subscriptions.**

The same fixture produced dashboard MRR **$116** and billing MRR **$187**. The dashboard sums each active plan's monthly price even for yearly subscriptions; billing normalizes the annual price by twelve. Dashboard ARR and ARPU inherit the error.

**Fix direction:** use one revenue calculation with explicit cycle/currency/current-subscription rules across dashboard, billing, analytics, and exports. Verify mixed monthly/yearly subscriptions and avoid aggregating unlike currencies as USD.

**References:** `server/admin/dashboard.ts:46`, `server/admin/billing.ts:126`, `server/admin/analytics.ts`.

**Remediation — completed December 15, 2026:** `server/admin/revenue.ts` now owns the shared current-subscription scope, USD eligibility rules and monthly normalization. Dashboard, billing totals/row values, platform analytics and the platform monthly rollover use it. Only current subscriptions for non-deleted organizations contribute; MRR includes active subscriptions with explicit USD currency, a recognized cycle and its corresponding non-null catalog price. Annual prices are divided by twelve and rounded per subscription before summing. Other/unspecified currencies and missing cycle/price values are excluded rather than inferred. Scheduled cancellation remains revenue-bearing while status is active. ARR and dashboard ARPU use the same USD cohort, preventing denominator drift. Billing rows show `-` for excluded revenue values; revenue descriptions identify the currency and estimate basis.

The analytics chart is explicitly labeled as current USD MRR grouped by subscription start month, rather than historical “new MRR.” [Revenue metric definitions](docs/PLATFORM_REVENUE_METRICS.md) document the calculation, current-catalog limitations and rollover timing. No dedicated platform MRR export endpoint was found; future exports should call the shared calculation. Previous monthly rollups are not backfilled, and the rollover retains its existing live-at-run estimate alongside prior-month activity metrics. Invoice/collection analytics are separate from platform catalog MRR.

Validation: **56 real database checks across two suites passed**, including 13 revenue consistency cases and 43 billing regressions. The revenue cases compare dashboard, billing, analytics, trend totals and row values across mixed cycles, per-subscription rounding, historical rows, deleted organizations, currency exclusions, trial/canceled/past-due status, scheduled cancellations, missing cycle/price and zero prices; the actual rollover route writes the same MRR/ARR. **38 focused unit tests passed**, along with application/test TypeScript checks, focused ESLint, formatting and diff checks. A real isolated Chromium check reproduced the original mixed-cycle fixture and verified **$187 MRR on dashboard, billing and analytics, $2,244 ARR and $46.75 ARPU**. Tests used synthetic local data only. No production migration or data rewrite is required.

### PO-009 — Several admin forms reject input without showing the field errors

**P2 · Source and browser validation checks confirmed.**

Status component inputs and incident title/body/date inputs do not receive their resolver errors. Several plan numeric inputs similarly omit their errors. A failed submission can leave the dialog open with no indication of which value needs correction. Incident affected-component errors are displayed, so a partially visible message does not establish that all validation errors are exposed.

**Fix direction:** pass `formState.errors` to every relevant control, associate descriptions/errors with fields, and provide a focusable error summary for cross-field failures. Check blank component submissions, missing incident title/body, reversed maintenance dates, and invalid plan prices/limits.

**References:** `components/admin/status/ComponentFormDialog.tsx`, `components/admin/status/IncidentFormDialog.tsx`, `components/admin/plans/PlanFormDialog.tsx`.

**Remediation — completed December 15, 2026:** shared controlled inputs, textareas and selects now subscribe to their own React Hook Form error state, including nested paths, while retaining explicit error-prop support. Visible messages and helper descriptions are connected to their controls using unique `aria-describedby` targets, and invalid fields expose `aria-invalid`. Select triggers also receive the form's focus ref and blur handler. Component, incident and plan dialogs have a focusable error summary: failed submission focuses it, and its buttons move focus to the relevant field, including nested probe values, affected components and maintenance dates. Affected-component checkbox errors are associated with the group and checkboxes. These dialogs use schema validation consistently instead of native numeric step validation preventing the resolver from running.

Plan feature-text edits now update the form's feature array before validation, with reset/default values kept in sync. Invalid feature lengths/counts can therefore appear in the summary and beside the textarea. Optional-number clearing is addressed separately under PO-010.

Validation: **36 unit tests across four focused suites passed**, covering required component fields, nested HTTP/signal probe errors, helper/error associations, summary and field focus, invalid plan prices/limits, edit forms, feature limits, maintenance date ordering, corrected submissions and existing shared-control/invoice/billing regressions. Application/test TypeScript checks, zero-warning focused ESLint, formatting and diff checks passed. A real isolated Chromium run verified component errors, incident title/body errors, reversed maintenance dates and negative plan-price errors, including summary/field focus; invalid submissions sent **zero Server Actions**. The first browser attempt timed out waiting for network idle during cold development compilation; the warmed rerun passed. Tests used synthetic local accounts only; no production data, provider calls or valid browser mutations were performed. No migration is required.

### PO-010 — Clearing an optional numeric field turns it into zero

**P2 · Source and browser component-editor reproduction confirmed.**

`ControlledInput` converts an empty number input to `0`. The component editor says “Empty = disabled” for automatic incidents, but its schema accepts null/undefined or a positive integer. Clearing the field cannot produce the documented disabled value and instead fails validation. Clearing nullable/unlimited plan limits has the same underlying conversion problem.

**Fix direction:** preserve empty optional numeric values and normalize them explicitly according to each schema's null/undefined policy. Do not globally substitute zero for missing input.

**References:** `components/form/controlled/input/ControlledInput/index.tsx:96`, `components/admin/status/ComponentFormDialog.tsx:138`, `schemas/admin/status-components.ts`.

**Remediation — completed December 15, 2026:** the shared numeric input preserves a genuine blank as an empty string instead of substituting zero. Schemas explicitly normalize that value: a blank automatic-incident threshold becomes `null` (disabled), while optional plan prices/limits become `undefined` and the existing persistence layer stores `null`. Explicit zero remains zero where the schema allows it; zero seat/client/project limits and a zero automatic-incident threshold remain invalid. Required numeric fields reject cleared input; plan display-order preprocessing prevents coercion from turning blank/null into zero. Invalid partial numeric input is not treated as an intentional blank.

The shared input also supports an explicit string value mode. The refund amount uses it because its form schema expects a string: entering a partial amount now preserves the correct type, and clearing it returns to the documented full-refund state. This changes neither provider refund rules nor authorization.

Validation: **55 unit tests across five suites passed**, including 19 numeric/schema/refund checks and the existing 36 validation/shared-control regressions. Cases cover clearing all optional plan numbers, blank/null/whitespace normalization, explicit zero, required-field errors, invalid/non-finite numbers, automatic-incident disabling and partial/full refund payloads. **Five real PostgreSQL checks passed** through the admin action paths with synthetic actor sessions, verifying stored nulls, stored zeros, disabling incident creation, rejection of required blanks and the platform-admin guard. A real isolated Chromium check verified optional fields remain visually blank, zero pricing remains `0`, and required numbers report errors; invalid browser submissions sent **zero Server Actions**. Application/test TypeScript checks, zero-warning focused ESLint, formatting and diff checks passed. All data and refund-provider responses used disposable local fixtures; no real refunds, production mutations or migrations were performed.

### PO-011 — Icon action buttons and collapsed navigation lack accessible names

**P2 · Browser and source review.**

Shared `TipButton`/`TipLink` render icon-only controls without `aria-label` or an equivalent accessible name. A tooltip shown on hover does not supply the missing name consistently. The admin collapse button is also unnamed, and collapsing the sidebar removes the link text without adding accessible labels.

This affected browser interaction through named controls as well as screen-reader/keyboard discoverability. Use the existing action label as the accessible name; add expand/collapse state and a descriptive name to the sidebar toggle.

**References:** `components/data-table/RowActions.tsx:119`, `components/layout/admin/AdminShell.tsx:72`, `components/layout/admin/AdminShell.tsx:101`.

**Remediation — completed December 15, 2026:** shared `TipButton` and `TipLink` use their existing label as `aria-label`, so icon controls have a stable accessible name before tooltip interaction and through disabled/loading states. Link URLs, download attributes and native button behavior are preserved. Admin navigation has a named landmark, each link retains its label while collapsed, and the active destination exposes `aria-current="page"`. Decorative navigation icons are hidden from the accessibility tree. The sidebar toggle is a named native button with explicit type, changing “Collapse admin sidebar”/“Expand admin sidebar” labels, `aria-expanded` and `aria-controls` linked to the navigation's unique ID. The maintained billing browser test now locates Change plan by accessible name instead of its SVG class.

Validation: **19 unit tests across three suites passed**, including six new icon/sidebar cases, existing accessibility primitive checks and billing-control regressions. Tests cover button/link names before hover, Enter/Space activation, disabled/loading state, link attributes, current-page state and all navigation destinations in both sidebar states. Axe scans reported no violations for the icon controls and expanded/collapsed shell in supported jsdom checks; jsdom's missing canvas implementation means these scans do not establish color-contrast compliance. A test-only `ResizeObserver` shim supplies the API required by real tooltip focus in jsdom. A real isolated Chromium check verified all **17 named navigation links**, keyboard collapse/expand, navigation while collapsed, updated current-page state and opening Change plan by its accessible name. Application/test TypeScript checks, zero-warning focused ESLint, formatting and diff checks passed. Only synthetic local accounts were used; no business mutations or production/provider changes were performed, and no migration is required. Mobile sidebar layout remains PO-012.

### PO-012 — The desktop sidebar leaves too little usable space on mobile

**P2 · Browser geometry/screenshot check included in the evidence.**

The sidebar initially remains 240px wide at narrow viewport sizes. On a 390px viewport this leaves about 150px for the main region before its 48px horizontal padding. Table controls, headings, and operational actions become cramped; a manual desktop collapse button is the only escape.

**Fix direction:** provide a responsive drawer or mobile navigation, useful content width/padding, and reachable action/filter controls. Check the organization list, billing, status editor, and detail tabs at narrow widths.

**Reference:** `components/layout/admin/AdminShell.tsx:38`.

**Remediation — completed December 15, 2026:** below 768px, the desktop sidebar is hidden and an accessible header button opens the existing modal Sheet primitive as a left navigation drawer. Desktop keeps its independent 240px/64px collapse state. Both navigation surfaces use one renderer and the same destinations, names and active-page rules. The mobile drawer provides a title, description, close control, focus trapping, Escape/outside dismissal and a scrollable navigation region sized to the dynamic viewport. It closes after destination selection, external pathname changes or crossing to desktop. Closing on mobile restores trigger focus; closing after a desktop resize focuses the current desktop destination, and media listeners are removed when the drawer closes.

The main region now occupies the full mobile viewport with 16px padding. Status page headers stack their actions, organization detail headings/values wrap safely, and all six detail tabs wrap into reachable rows. On a 390px viewport, the main region measures **390px with 358px of content width**, instead of the previous roughly 150px main region before padding. Wide tables retain their own horizontal scroll area without expanding the page.

Validation: **25 unit/accessibility checks across four suites passed**, including six new mobile drawer cases and existing desktop/sidebar, primitive and billing regressions. They cover destination names, current state, close control, Escape/focus return, route changes, desktop resize/listener cleanup, focus trapping and supported axe checks. Application/test TypeScript checks, zero-warning focused ESLint, formatting and diff checks passed. A real isolated Chromium matrix checked **12 page/viewport combinations**: organizations, billing, status components and organization details at **320px, 390px and 767px**. Every page's scroll width matched its viewport, and the main region used the full width. Filter popovers and their selects, billing/status dialogs, and every detail tab were reachable. Additional checks verified drawer scrolling/focus at **320×568**, Escape/outside/navigation closure, body unlock and desktop focus at the exact **768px** breakpoint, plus preserved desktop collapse/expand behavior through resizing. Mobile detail and drawer screenshots were visually inspected.

Browser checks used rendered-control readiness after an initial network-idle timeout, and dismissed the cookie banner through “Reject non-essential” before testing the bottom desktop control. No Server Actions were sent by the browser scenarios, and no production/provider changes or migration were required. The organization table still emits the already documented nested-button warning; that remains PO-013 and was not changed in this layout fix.

### PO-013 — Organization table nests a checkbox button inside a sort button

**P2 · Runtime React warning and source confirmed.**

The organization name column puts a Radix checkbox in its header and is sortable. `DataTable` wraps the entire header in a `<button>`, so the checkbox's own button becomes a descendant button. React explicitly reports invalid nesting and a hydration error risk.

**Fix direction:** render selection and sort controls as sibling interactive elements; verify select-all does not also sort, and check both server rendering and keyboard behavior.

**References:** `components/admin/organizations/OrganizationsTable.tsx`, `components/data-table/DataTable.tsx:497`.

**Remediation — completed December 15, 2026:** the select-all checkbox now belongs to the existing non-sortable selection column, aligned with the row checkboxes. The Organization header contains only its text and sort button, removing the nested interactive markup. Selection callbacks, mixed state and selections retained across pages remain intact. Generic sortable headers expose their current direction through `aria-sort`, and the column contract documents that sortable header content must be non-interactive. The other rich admin selection headers (users/invitations) were reviewed and already use dedicated non-sortable columns.

Verification also found that the table's default ascending direction was omitted from the URL while the organizations server parser defaults to descending. Ascending choices are now serialized explicitly, so both client state and server row ordering agree; resetting sorting still removes the sort/order parameters and resets pagination without discarding unrelated filters.

Validation: **21 unit checks across three suites passed**, including five new organization selection/sort cases and existing local-table/navigation regressions. They verify server-rendered checkbox/header placement, no nested client buttons or related React warnings, select-all without URL changes, sorting without selection changes, ascending/descending/reset URL states, keyboard Space/Enter activation and mixed selection across page changes. A real isolated Chromium flow verified five synthetic organization rows, independent selection and sorting, actual ascending/descending server results and reset ordering, preserved filters, pagination reset, and **zero nested-button/hydration warnings**. Browser scenarios sent **zero Server Actions**. Application/test TypeScript checks, zero-warning focused ESLint, formatting and diff checks passed. Browser completion waits for rendered row updates rather than the lifetime of development response streams. No production data/provider changes or migration were required.

### PO-014 — Destructive API-key/webhook actions execute without confirmation

**P2 · Source confirmed; key deletion is browser-tested with its request intercepted.**

Key revoke/delete and webhook deactivate/delete handlers send their mutation immediately from icon buttons. Billing cancellation also executes directly. Unlike the organization/user deletion flows, these controls do not first confirm the target and operational impact.

**Fix direction:** add target-specific confirmation for destructive/disruptive actions, accessible names, pending states, and actionable server error messages. The browser review blocks mutation requests; an intercepted request is evidence of the missing confirmation, not a successful deletion.

**References:** `components/admin/api-keys/ApiKeyActions.tsx`, `components/admin/webhooks/WebhookActions.tsx`, `components/admin/billing/BillingRowActions.tsx`.

**Remediation — completed December 15, 2026:** API-key revoke/delete, webhook deactivate/delete and billing cancellation/resume now open a shared accessible alert dialog before invoking their mutation. Key confirmations identify the key name, visible prefix and organization; webhook confirmations identify the name and organization without copying endpoint secrets; billing confirmations identify the organization and explain period-end cancellation or renewed billing. Copy states the loss of access/deliveries or permanent deletion where applicable. The dialog focuses Cancel first and restores trigger focus after dismissal. Cancel and Escape make no request.

Confirmation uses a synchronous request lock as well as disabled pending controls, preventing duplicate requests and dismissal while an operation is in flight. The dialog remains open on failure, announces a visible error and allows a deliberate retry; success closes it, emits the existing success message and refreshes the list. Key/webhook errors map HTTP status to reviewed session/permission, missing-item, conflict, throttling or unconfirmed-result instructions rather than showing arbitrary response bodies. Successful HTTP responses must also confirm `{ ok: true }` (or be empty 204 responses) before reporting success. Network/unexpected errors explain that the outcome must be checked before retrying; billing retains the provider/local partial-failure message from PO-007. Existing backend authorization and billing/provider behavior remain in place.

Validation: **67 unit checks across four focused suites passed**, including 21 key/webhook confirmation cases, billing confirmation/cancellation regressions, action authorization/error handling and navigation accessibility checks. Cases verify target descriptions, safe initial focus and focus return, request-free Cancel/Escape, exact confirmed request methods/payloads, pending double-click/Escape protection, failure/retry, inactive rows, unexpected payloads and private-error handling. Supported axe checks passed for the alert dialog; jsdom scans do not establish color-contrast compliance. Application/test TypeScript checks, zero-warning focused ESLint, formatting and diff checks passed. A real isolated Chromium flow exercised all six operations, including the 320px confirmation layout: **eight REST attempts were intercepted and two billing Server Action requests were blocked before handlers**, verifying cancellation sends no mutation and failures remain visible. No real mutations, refunds or Stripe calls occurred; no migration is required. Browser success responses are fixture responses, not evidence of backend deletion; the scope here is confirmation behavior. Broader platform audit visibility remains PO-015.

The browser run also surfaced the existing relative-time hydration mismatch in the webhook table (`formatDistanceToNow` on creation dates). That separate finding remains PO-022; the confirmation checks passed after the client recovered, and this task does not claim warning-free page hydration.

### PO-015 — The admin audit UI omits platform-admin action records

**P1 · Source confirmed.**

Admin mutations generally write `platformAdminActions`, but the admin Audit Logs list/export reads `auditLogs`. There is no corresponding platform-admin-actions view in the reviewed admin navigation. An operator cannot investigate their own plan, key, user, organization, and billing changes through the apparent platform audit screen. Status component mutations also lack comparable admin-action logging.

**Fix direction:** provide a first-class platform audit feed/export with actor, reason, target, before/after state and outcome. Ensure sensitive admin mutations write it reliably; do not solve this by exposing unrestricted raw database rows.

**References:** `server/admin/audit-logs.ts:65`, `app/admin/audit-logs/page.tsx`, `constants/admin/navigation.ts`, `server/admin/api-keys.ts:109`, `server/actions/admin/status-components.ts`.

**Remediation — completed December 15, 2026:** the existing audit page now combines `platform_admin_actions` and workspace `audit_logs`, identifies the source and retains both sources by default. Source-prefixed IDs prevent collisions; timestamp plus ID ordering makes pagination deterministic. Shared source, actor, entity, search and validated inclusive UTC date filters apply to both list and export. Expanded details show the full target ID, reason, reviewed before/after state and outcome. Legacy reasons stored in after snapshots remain visible. “Recorded (outcome not established)” distinguishes existing records from explicitly completed database changes. CSV retains all active filters, is capped at 10,000 matching rows, served without caching and protected by the existing independent platform-admin guard. CSV values are quoted correctly and spreadsheet formula prefixes are neutralized.

Server-side allowlist projection prevents unknown or nested snapshot/metadata fields, probe URLs and credential configuration from being copied to the client or CSV. Stored rows are not exposed wholesale. Operator-authored names/reasons remain text; this projection does not claim arbitrary-text secret detection. Status-component create/update/toggle/delete now commit the component change and audit insert together; update/toggle capture locked before state. Reordering batches its row changes and audit records in one transaction. These records include reviewed component fields and an explicit completed outcome, with infrastructure failures reduced to a generic UI message and registered diagnostic. No-op/missing/forbidden operations do not create phantom completed records.

Validation: **25 real PostgreSQL checks across two suites passed**, including 20 audit-feed/mutation cases and five numeric-persistence regressions. They cover both sources and colliding IDs, stable pagination, source/actor/entity/date filtering, list/export parity, legacy reasons, the 10,000-event cap, CSV formula safety, secret-marker exclusion, route authorization and all five component mutation types. Audit-insert failures roll back create, update, toggle, delete and reorder. **34 unit checks across three suites passed**, covering audit details/outcome wording, filtered export links, status forms and diagnostic privacy. Application/test TypeScript checks, zero-warning focused ESLint, formatting and diff checks passed. A real isolated Chromium flow verified both source filters, reason/state display, sanitized page/CSV responses, a real synthetic status-component creation appearing as Completed in both UI and export, and **403 for an organization owner's export request**. No production data or provider calls were touched, and no migration is required.

[Audit feed definitions and limits](docs/PLATFORM_AUDIT_FEED.md) document field projection, UTC ranges, outcomes and export behavior. This adds visibility and missing status-component audit coverage; it does not backfill history, prove legacy outcomes, record every failed attempt or retroactively make every existing admin writer atomic. Earlier provider/local reconciliation limits remain applicable.

### PO-016 — Configurable HTTP probes bypass outbound-network and secret-selection boundaries

**P1 · Source confirmed; no internal-network or real-secret exploitation attempted.**

The component schema accepts an arbitrary nonempty URL and environment-variable name. The probe resolves `process.env[authValueEnv]`, places the value in the selected header, and calls native `fetch` with default redirect behavior. It does not use the application's guarded outbound transport or bind the credential to an approved target origin.

**Impact:** an attacker controlling a platform-admin session or stored probe configuration could target internal network services or direct a configured server secret to an attacker-controlled endpoint. Platform-admin status should not implicitly grant arbitrary deployment-secret export.

**Fix direction:** define approved probe origins, protocols and credential aliases; bind each credential to its allowed destination; reject private/link-local/metadata destinations and unsafe redirects using the established outbound policy. Preserve explicitly scoped localhost support only in test/development fixtures.

**Remediation — completed December 15, 2026:** component create/update actions validate approved origins and credential configuration before mutation; execution revalidates stored inputs independently. The application origin is approved by default, with extra public HTTPS origins configured only through server environment. Public probes use the existing DNS-pinned guarded transport: exclusively public addresses, verified TLS, no shared sockets or DNS re-resolution, five-second timeout, bounded response headers, discarded bodies and rejection of every redirect. Private/link-local/metadata destinations, mixed DNS answers and alternative IP encodings are blocked.

The legacy `authValueEnv` field now accepts only the fixed `STATUS_MONITORING_API_KEY` alias paired with `X-API-Key`; it no longer selects arbitrary environment variables. The key is bound to the app origin's exact `GET /api/v1/clients` path without query parameters, including when extra origins are approved. Missing credentials fail before networking. Local HTTP requires explicit `STATUS_PROBE_ALLOW_LOCAL=1` in development/test, is limited to the configured loopback app origin and port, pins localhost to numeric loopback and rejects redirects; production ignores the opt-in. Probe execution returns safe failures for malformed stored configurations or unexpected errors without returning raw provider/network exception details. Form guidance and field validation explain the supported configuration.

Validation: **124 focused unit/regression tests and 30 real PostgreSQL tests passed**. Coverage includes approved and rejected credential/destination combinations, DNS rebinding resistance, private/mixed DNS answers, redirects without follow-up requests, downstream 401 reporting, missing keys and a real loopback HTTP fixture. Database checks verify rejected create/update operations leave component state and audit history unchanged, supported aliases persist without the raw key, and existing audit/numeric persistence behavior remains intact. Real isolated Chromium verified visible credential errors, server rejection of an unapproved origin and successful saving of the supported monitoring configuration. Application/test TypeScript, focused zero-warning ESLint, formatting and diff checks passed. Synthetic local accounts and disposable databases only; no real provider calls, production configuration changes or production migration were performed.

[Status probe security and rollout](docs/STATUS_PROBE_SECURITY.md) documents canonical origins, optional environment settings, compatibility and the distinction between a successful cron invocation and a healthy downstream probe. No database migration is required. Existing unsafe custom configurations fail closed until corrected; production credentials are not generated or rotated by this change.

**References:** `schemas/admin/status-components.ts`, `server/status/probe-policy.ts`, `server/status/probe.ts`, `server/status/local-probe.ts`, `server/actions/admin/status-components.ts`, `tests/unit/status-probe-policy.test.ts`, `tests/database/admin-audit-feed.test.ts`.

### PO-017 — Organization detail passes complete settings across the client boundary

**P1 · Source and browser response confirmed with a synthetic secret marker.**

`getAdminOrgDetail` selects the complete organization settings row and returns it as `detail.settings`; the server page passes the complete detail object to client component `OrgDetailTabs`. The settings include SSO configuration, although the visible settings tab only needs a short allowlist of display fields. A browser response check confirmed that the synthetic SSO client-secret marker appears in the delivered HTML/Flight payload. Its value is not included in the evidence output. This unnecessarily sends secret-bearing configuration to the browser.

**Fix direction:** construct a dedicated admin organization-detail DTO that excludes SSO client secrets and other operational secrets before serialization. Add a response/Flight regression test using a synthetic secret marker; do not verify this by printing real secrets.

**Remediation — completed December 15, 2026:** `getAdminOrgDetail` now selects only reviewed fields and returns an explicit shared `AdminOrganizationDetail` contract. The server page and client tabs use this contract rather than an inferred database/service row type. Settings expose only the six display values needed by the Settings tab; SSO configuration, role-permission configuration and unrelated operational fields are excluded at the SQL projection boundary. The logo URL is replaced by a SQL-computed `hasLogo` flag, retaining the Set/None display without serializing signed URLs. Organization, membership and subscription queries also omit unused fields. Visible information, date/null behavior, tenant-scoped related lists and soft-delete filters are preserved.

Validation: **nine real PostgreSQL tests passed**, covering exact returned keys at every level, synthetic SSO/logo secret exclusion, unchanged stored SSO configuration, preserved display values/dates, absent settings/subscriptions, logo null/empty/present cases, tenant boundaries, soft-deleted rows and unknown organizations. A guarded disposable-database test adds/removes an extra operational settings column and verifies it is excluded. The **isolated Chromium regression passed** for normal-detail HTML, an SSO-detail Flight response from actual client navigation, all six tabs and denial of a non-admin workspace user. Shared critical-test seeds provide synthetic markers so this response regression remains runnable through the repository's standard isolated browser runner. Application/test TypeScript checks, zero-warning focused ESLint, formatting and diff checks passed. No production data, credentials, provider calls or environment configuration were changed; no migration is required.

[Admin organization detail contract](docs/ADMIN_ORGANIZATION_DETAIL.md) documents the boundary and review rules. This does not detect secrets manually entered in display text, rotate previously exposed credentials or change the separate PO-024 issue for unbounded related lists.

**References:** `types/admin/organization-detail.ts`, `server/admin/organizations.ts`, `app/admin/organizations/[id]/index.tsx`, `components/admin/organizations/OrgDetailTabs.tsx`, `tests/database/admin-organization-detail.test.ts`, `tests/critical/admin-organization-detail.spec.ts`.

### PO-018 — Platform admins lack a visible account-security/MFA management route

**P1 · Source and browser review; security workflow gap.**

The admin shell exposes sign-out but no profile, password, MFA enrollment, or own-session management entry point. Workspace settings are deliberately unavailable to platform admins. The platform-admin access policy checks the admin flag, not whether MFA is enrolled; the synthetic admin with MFA disabled successfully entered the console.

**Fix direction:** add dedicated own-account security flows usable independently of tenant subscriptions and enforce an explicit MFA policy for privileged access, with a reviewed enrollment/recovery path. Do not simply redirect platform admins into workspace settings.

**Remediation — completed December 15, 2026:** platform administrators now have a dedicated `/account/security` route and named navigation entry for their own identity, password, MFA and sessions. Enrollment and self-session controls remain available independently of organizations, subscriptions and administrative MFA proof. Administrative access requires an eligible current platform role and a successful native TOTP/backup-code verification bound to the current session, not just an enrollment flag. The layout and all 21 admin pages enforce this before page data reads; existing API/Server Action guards inherit the shared policy. Unverified administrators are directed to account security without tenant access or a role/subscription bypass.

A Better Auth plugin records server-side proof only after successful native factor verification, using rotated enrollment sessions where applicable. Proof records hash the session token, bind to the current verified factor secret and expire within 12 hours or the session expiry, whichever comes first. Changing/disabling the factor invalidates existing bindings; revocation still invalidates authentication. Password-only, email-code and trusted-device sign-ins cannot create proof. Native setup-URI retrieval, factor replacement and backup-code regeneration require proof once a factor is enabled; administrators cannot disable required MFA. Signed-in verification receives per-account throttling and fails closed on limiter outage. Native one-time backup-code recovery is available on the security page and sign-in challenge. Password changes from the admin security page revoke other sessions. Enrollment now displays a local authenticator key instead of sending the secret to an external QR service. The existing nightly job performs bounded expired-proof cleanup without affecting other authentication workflows.

The security page waits for hydration before exposing interactive enrollment controls. It explicitly permits a same-user session rotation while setup is open so the authentication provider's enrollment rotation does not discard unsaved backup codes. Default session-ID checks remain enforced elsewhere; user changes, revocation and workspace changes still trigger identity protection. This does not relax server-side MFA policy.

Validation: **101 focused unit/regression tests, seven real PostgreSQL tests and two isolated Chromium flows passed**. Tests cover native verification outcomes, unverified reset denial, throttling/outage handling, purpose/role boundaries, all page guards, session/factor binding, expiry and bounded retention. Real native-auth/browser checks verify enrollment and backup-code display, current-session privilege access, denial of older sessions and password-only reset attempts, invalid-code feedback, interactive backup recovery, replay rejection, own-session listing without tokens and revocation. The organization-detail HTML/Flight and six-tab regression passes with MFA enabled. The query-isolation suite and explicit rotation tests cover retained setup state and user/revocation boundaries. Application/test TypeScript checks, focused zero-warning ESLint, formatting and diff checks passed. One navigation/axe check exceeded its five-second timeout during concurrent compilation; the complete focused suite passed with a 15-second per-test budget after stopping the test app. Supported axe checks do not establish color contrast in jsdom. Synthetic accounts/disposable databases only; no real enrollment, provider calls or production configuration changes were performed.

[Platform account security and recovery](docs/PLATFORM_ACCOUNT_SECURITY.md) documents the enforced policy, enrollment, offline backup codes, deployment behavior and operator-controlled identity verification if all factors are lost. No unauthenticated recovery or policy-bypass endpoint was added. No migration, new environment key or additional cron job is required. After deployment, existing unverified administrators must enroll/verify through the dedicated route before returning to the console. Account/configuration blockers PO-001 and PO-002 remain separate.

**References:** `app/account/security`, `server/auth/platform-mfa.ts`, `server/auth/platform-mfa-plugin.ts`, `server/auth/admin-page.ts`, `server/auth/session-policy.ts`, `constants/admin/navigation.ts`, `components/security/MfaSection.tsx`, `tests/critical/platform-account-security.spec.ts`.

### PO-019 — Component list does not expose the most recent probe failure details

**P2 · Source and browser review.**

The status component table shows configuration and cached state, but not a read-only latest-check timestamp, HTTP status/error, or probe history. Operators diagnosing an existing failure have to run “Probe now” and/or inspect the network response. Running a probe is a mutation and can affect checks, state and incident automation.

**Fix direction:** add a read-only diagnostic detail/history view with last checked time, target result, HTTP status, error category, credential configuration presence and state-transition explanation. Redact secrets and distinguish probe-API HTTP success from the target service's result.

**Remediation — completed December 15, 2026:** each component row now exposes a named View probe diagnostics link to a dedicated guarded server-rendered page. It shows the latest check and up to 50 recorded results, ordered by timestamp/ID, with UTC check times, pass/fail outcome, target HTTP status, latency and reviewed failure categories/guidance. Opening or refreshing the page does not run a probe, modify cached state/history, send provider requests or trigger incident automation. Unknown components return 404. The page requires verified platform-admin access before data reads, including direct/Flight loads.

Diagnostics project a dedicated safe object rather than returning stored raw errors or full probe configuration. Legacy exception text, request bodies, URL paths/queries, embedded credentials and secret values are withheld. Current approved-origin/method/expected-status summaries and server credential-presence flags help distinguish unsupported configuration, missing monitoring keys and recorded target authentication rejection. Presence does not prove credential validity. The page explains why a cron/Probe now HTTP 200 is independent of target health, the five-check/three-leading-failure state rules, maintenance override and configured incident threshold. Cached state and state derived from current records are shown separately; concurrent reads are not represented as an atomic snapshot, and current settings are not claimed to be historical configuration snapshots. Inactive monitoring and absent history/status/latency values are explicit.

Validation: **nine focused unit/authorization checks, five real PostgreSQL tests and one isolated Chromium flow passed**. Coverage includes reviewed categories and unknown-error redaction, newest-first/50-result bounds, target 401, credential presence without values, unsupported configuration, empty/inactive/missing components and unchanged component state/timestamps/history across repeated reads. Chromium verified the row link, target status/latency/authentication guidance, redaction in rendered HTML after refresh, no Probe now request, one unchanged historical result and denial of a non-admin account. Application/test TypeScript, focused zero-warning ESLint, formatting and diff checks passed. Tests used synthetic records and disposable local databases; no production probes, provider calls or real credentials were used. No migration, environment key or cron job is required.

[Read-only probe diagnostics](docs/STATUS_PROBE_DIAGNOSTICS.md) documents the available data and limitations. The component list's separate pagination/scale issue remains PO-024; diagnostic history is bounded independently.

**References:** `app/admin/status/components/[id]/page.tsx`, `server/admin/probe-diagnostics.ts`, `components/admin/status/ComponentActions.tsx`, `tests/database/probe-diagnostics.test.ts`, `tests/unit/probe-diagnostics.test.ts`, `tests/critical/probe-diagnostics.spec.ts`.

### PO-020 — Canceled subscriptions are offered a free-trial recovery path that does not recover access

**P2 · Real-account screen reproduced; backend no-op established from source without invoking billing mutations.**

The canceled account sees “Start Free Trial” and “Skip for now - start my 14-day free trial.” `/api/billing/trial` returns `{ok:true}` whenever a current-subscription pointer already exists, without changing the canceled subscription. The skip handler then navigates to the dashboard, whose policy returns the account to `/plans`.

**Fix direction:** distinguish never-subscribed, eligible trial, expired trial, and canceled paid accounts. Offer a valid reactivation/checkout flow and return an explicit ineligible result for trial attempts that cannot grant access. Do not grant repeat trials to solve the loop.

**Remediation — completed December 15, 2026:** the plans route now reads explicit recovery eligibility from current and historical subscriptions. Only a never-subscribed workspace with an enabled local free trial sees the trial action, using the free catalog plan's configured duration (null retains the existing 14-day default). Canceled, expired-trial and historical accounts do not receive another trial, including when the current pointer is absent. Billing managers receive paid checkout and existing-billing actions as appropriate; members are directed to an owner/administrator. Paid plan buttons say Continue to checkout rather than promising a free trial. Custom-price entries consistently use Contact Sales. Controls wait for hydration and use an in-flight request lock.

The trial endpoint no longer returns successful no-ops for canceled or expired subscriptions. It returns HTTP 409 / `TRIAL_INELIGIBLE` when another trial cannot grant access. Initial admission locks the workspace row and creates the trial subscription and current pointer in one transaction, rechecking history after lock acquisition. Concurrent trial requests serialize; safe retries succeed only while the existing local free trial still grants access. Pointer-insertion failure rolls back the subscription insert. The UI requires explicit `{ok:true,hasAccess:true}` before navigating and displays rejected/ambiguous responses without entering the dashboard loop.

Checkout independently enforces billing permissions and an active purchasable catalog row, rather than accepting an environment price for missing/inactive plans. Existing nonterminal provider subscriptions/payment failures and accessible paid subscriptions direct users to Billing instead of creating another checkout. Local free trials retain their legitimate paid-upgrade path. Canceled subscriptions can proceed through paid checkout; verified provider/webhook updates remain authoritative for activation. No real subscription was reactivated or granted a repeat trial by this change.

Validation: **15 focused UI/API tests, ten real PostgreSQL tests and one isolated Chromium flow passed**. Tests cover recovery choices, configured duration, confirmed-access navigation, explicit ineligibility, role checks, checkout metadata/catalog boundaries, inactive/zero-day trials, safe retry, historical/missing-pointer cases, concurrent admission and pointer-failure rollback. Chromium verified canceled-workspace copy, absence of repeat-trial controls, a real 409 trial response without navigation, and a new synthetic workspace's real seven-day trial creation and dashboard access. Application/test TypeScript, focused zero-warning ESLint, formatting and diff checks passed. The expired temporary snapshot was rebuilt, with dependencies and checksum-verified local PostgreSQL restored; early checks against the partially restored dependency tree were repeated after restoration. All database/browser operations used disposable synthetic fixtures. Stripe checkout was mocked in API tests; no real provider payment, production database change or live credential use was performed.

[Subscription recovery](docs/SUBSCRIPTION_RECOVERY.md) documents the endpoint contract, transaction scope and rollout. No migration, new environment key or cron job is required. Real paid recovery still requires working catalog price/provider/webhook configuration. PO-002's real-account configuration remains a separate blocker; the missing account-switch control was subsequently completed in PO-023 below.

**References:** `server/subscription/recovery.ts`, `app/plans/page.tsx`, `components/plans/PlansPage.tsx`, `app/api/billing/trial/route.ts`, `app/api/billing/checkout/route.ts`, `tests/database/billing-recovery.test.ts`, `tests/unit/plans-recovery.test.tsx`, `tests/unit/billing-recovery-routes.test.ts`, `tests/critical/billing-recovery.spec.ts`.

### PO-021 — Platform-admin seeding has a predictable password fallback and logs it

**P1 · Source confirmed; seed script was not executed against the connected database.**

The privileged bootstrap script supplies a fixed password when the environment variable is missing and includes the configured password in its output for a newly created account. That makes an administrative bootstrap dependent on remembering an optional override and can expose the credential through terminal/CI logs.

**Fix direction:** require an explicitly supplied strong bootstrap secret through a safe input mechanism, avoid logging it, refuse inappropriate production invocation, and document an audited promotion/bootstrap process. Existing accounts must not be silently re-created or have their passwords reset.

**Remediation — completed December 15, 2026:** the privileged bootstrap CLI now defaults to a configuration-only dry run with no database connection, requires explicit create/promote mode, target email, matching database host/explicit port and name, reason and external approval reference, and deliberately does not auto-load `.env`. It refuses production application, Vercel and CI runtimes; remote operator use requires an additional explicit flag. The previous password environment mechanism is rejected. Creation requires a bounded strong 16–128-character password through non-echoed piped stdin, with no password argument or fallback. Output omits raw credentials/hashes, connection strings, SQL parameters and driver errors; unexpected failures are reported as unconfirmed rather than echoing exceptions.

Create refuses any existing email and commits the new user, Better Auth credential hash and audit record atomically. It does not falsely assert email verification or create tenant access. First-admin creation requires an explicit flag and an empty administrator population; later operations require an eligible existing recorded admin actor. A transaction-wide advisory lock serializes this tool's operations and predicates recheck eligibility after acquisition. Promotion is separate, preserves credentials/MFA, rejects ineligible or already-admin targets, revokes existing target sessions and records reviewed before/after role state in the same transaction. Audit failure rolls back user/credential creation or role/session changes. Approval references are included in audit reasons and provenance. The first administrator is explicitly recorded as a bootstrap anchor; that does not prove an authenticated self-promotion. Actual human authorization and operator identity remain part of the external approval/database-access process.

Validation: **19 focused unit/CLI checks and eight real PostgreSQL tests passed**. Tests cover unsafe runtimes/flags, explicit target matching and remote acknowledgement, bounded secret input, weak-password rejection, no-contact dry run, concurrent first-admin admission, hashed credentials, duplicate refusal without reset, promotion/session revocation, actor/target eligibility and audit rollback. Real CLI subprocess tests pipe only synthetic secrets and verify secret-free success output and sanitized database-failure output. Application/test TypeScript, focused zero-warning ESLint, formatting and diff checks passed. Only synthetic accounts in disposable local databases were created/promoted; no real account, password, deployment or production database was changed. This CLI-only change does not require browser testing, a migration or new application environment keys.

[Platform administrator bootstrap](docs/PLATFORM_ADMIN_BOOTSTRAP.md) documents dry-run/apply commands, masked PowerShell input, target confirmation, initial actor limitations, external approvals, email/MFA follow-up and ambiguous-failure review. Runtime/admin MFA remains mandatory. The real-account discrepancy in PO-001 is not resolved by silently promoting that account.

**References:** `scripts/seed-platform-admin.mjs`, `scripts/platform-admin/bootstrap.mjs`, `tests/unit/platform-admin-bootstrap.test.ts`, `tests/database/platform-admin-bootstrap.test.ts`.

### PO-022 — Relative timestamps can cause hydration failure on admin pages

**P2 · Browser/runtime reproduced on the API Keys table.**

The server rendered “3 minutes ago” while the client rendered “4 minutes ago” for the same key's creation timestamp. React reported a hydration mismatch and regenerated the tree. The cells call `formatDistanceToNow` independently on the server and client; initial rendering is not pinned to a shared reference time. Slow loading or crossing a formatting boundary is enough to trigger the mismatch.

**Fix direction:** render a stable initial timestamp/reference time, then refresh relative labels after hydration. Review other admin tables and dashboard lists using the same pattern, and test hydration across a minute boundary. Keep this separate from the invalid nested buttons in PO-013.

**References:** `components/admin/api-keys/ApiKeysTable.tsx:85`, `components/admin/users/UsersTable.tsx`, `app/admin/index.tsx`.

**Remediation — completed December 15, 2026:** admin relative timestamps now share a `RelativeTime` component that renders an exact ISO UTC value on the server and first hydration pass, then switches to relative labels after hydration. A single shared minute timer refreshes mounted consumers and is released on final unmount. Exact timestamps remain in semantic `time` attributes and tooltips; no hydration warning is suppressed. Dashboard lists, user/session/audit details, keys, webhooks/deliveries, billing, support, contacts, organization lists/details and invitations use this path. Absolute incident and organization timestamps use explicit UTC output, and analytics day labels specify UTC.

Clock-dependent API-key expiry, webhook processing-lease expiry and SLA indicators also wait for the shared post-hydration clock. Expiring keys initially show Checking with revoke unavailable, processing events remain Processing until evaluated, and SLA indicators wait for the clock. Backend authorization and mutation admission remain authoritative. Relative wording can still reflect an incorrect browser clock after hydration, and refreshes can lag by up to one minute; these do not cause initial markup divergence.

Validation: **38 unit tests passed across three focused suites**, including 12 timestamp/clock regressions and 26 existing organization-selection/action-confirmation checks. Tests cover server output independence from the render clock, hydration across minute/expiry/lease/SLA boundaries, future dates and prop changes, missing/invalid inputs, explicit/offset-less ISO normalization, Strict Mode and one-timer cleanup. An isolated real Chromium regression passed API Keys, Users, Organizations and the admin dashboard with a Pacific/Auckland browser timezone and a browser clock two minutes ahead of the UTC server, checking absolute server timestamps, relative hydrated labels and absence of hydration errors. Application/test TypeScript, zero-warning focused ESLint, formatting and diff checks passed. Only synthetic local accounts/data were used; no production account/provider changes, migration or new environment key is required. See `docs/ADMIN_TIME_RENDERING.md`.

### PO-023 — Subscription recovery page has no visible sign-out/account-switch action

**P2 · Real-account browser and source confirmed.**

The canceled account is redirected to `/plans`, where the UI offers plan/trial actions but no sign-out or change-account control. This makes it difficult to leave the wrong workspace identity and use the separate platform-admin login, especially when the usual application shell is inaccessible. The review had to sign out its own session through the authenticated sign-out endpoint instead of a page control.

**Fix direction:** include a safe sign-out/change-account action and a clear current-account indicator on onboarding, subscription recovery and other access-gated screens, independently of workspace entitlements.

**References:** `components/plans/PlansPage.tsx`, `app/plans/page.tsx`.

**Remediation — completed December 15, 2026:** the plans page now shows the signed-in email and workspace name above billing choices, with a named Sign out and switch account control. It is available to non-billing members and with an empty catalog. The shared control also appears across onboarding steps, including without a workspace, and on authenticated IP-blocked/unauthorized screens. Anonymous denied visitors retain a sign-in link without a fabricated account label. Only the reviewed email/workspace labels cross into this component; no credentials or session identifiers are added to its props.

The action uses the existing `signOutAndNavigate` boundary and fixed `/auth/sign-in` destination, retiring private query caches/streams before cookie changes and full document navigation. It waits for hydration, locks repeated activation, and disables billing actions while switching; pending billing requests also disable account switching. Confirmed logout failures permit retry with a generic error/toast that survives query-scope remounts. Network/session ambiguity retains the shared authoritative reload behavior. Switching does not complete onboarding, create a trial, change memberships/subscriptions, grant platform privileges or create a monitoring API key.

Validation: **35 unit tests across five focused suites passed**, covering current-account labels, anonymous fallbacks, no-workspace onboarding, non-billing/empty-catalog recovery, keyboard activation, duplicate-click locking, sanitized errors/retry, both directions of billing/sign-out exclusion and existing private query/stream retirement. **Two isolated Chromium checks passed:** a canceled account receives a synthetic logout failure, remains signed in, retries successfully, then signs in as the separate synthetic platform administrator and reaches API Keys after MFA; an account without a workspace signs out from onboarding without submitting any setup Server Action. The recovery switch sent zero trial/checkout requests, and both successful logouts returned a null native session. Application/test TypeScript, focused zero-warning ESLint, formatting and diff checks passed. Only disposable synthetic accounts/data were used; no real account, production subscription or provider mutation was performed. No migration or new environment key is required. Operational behavior is documented in `docs/SUBSCRIPTION_RECOVERY.md`.

### PO-024 — Some admin list/detail reads remain unbounded

**P2 · Source confirmed; large-volume performance test not run.**

The incident list reads all incidents and all incident-component links. Organization detail reads all members, projects and clients and passes them to client tabs. Local table pagination does not bound the underlying database query or serialized payload. These paths will grow with customer and incident history even though other admin tables use server pagination.

**Fix direction:** add bounded, independently paginated detail-tab/list queries and stable ordering, retrieve only the fields needed by the active view, and measure representative large organizations/history in an isolated fixture.

**References:** `server/admin/status-incidents.ts:listAdminIncidents`, `server/admin/organizations.ts:getAdminOrgDetail`, `components/admin/organizations/OrgDetailTabs.tsx`.

**Remediation — completed December 15, 2026:** organization detail now loads only the selected tab: overview reads the reviewed header; Settings/Subscription fetch their singleton data only when selected; Members/Projects/Clients fetch one bounded SQL page with matching counts. Inactive collections are empty and inactive singleton data is null in the explicit browser contract. Each collection has independent prefixed URL parameters for page/size, search, exact status/role filters and allowlisted sort/order. Filters operate before SQL limit/offset across the full tenant collection; searches treat SQL wildcard characters literally. Pagination defaults to 20, caps at 100 and preserves the shared maximum offset. Stable ID tie breakers, nullable-date ordering, tenant boundaries and project/client soft-delete exclusions remain explicit.

Active and resolved incidents are queried/paged separately rather than splitting a complete history array in the browser. List queries project only displayed fields and correlate linked names/counts to returned incidents, displaying at most 20 component names per row with an explicit remaining count. Independent section links preserve one another's page state. Tab selection, filters, sort, reload and browser history use URL state; filtering/sorting resets only the selected collection's page, and First/Previous links recover an emptied later page. Platform page authorization still occurs before all data reads. Existing status-component configuration selection and individual incident-detail/timeline workflows are outside this list-pagination change.

Validation: **19 real PostgreSQL checks across two suites, 11 unit checks and three isolated Chromium workflows passed**. The representative fixture uses 240 rows per main collection, with tenant/deletion cases, repeated timestamp ties, custom member roles, invalid/oversized/out-of-range pagination, full-collection filtering, literal wildcard search and an incident linked to 25 components. Service DTOs measured 331 bytes for overview, 3,018 for 20 projects and 5,417 for 20 incidents, with 201 ms combined for those three local reads. These exclude framework payload overhead and do not establish production latency. The attempted 1,200-row setup timed out in fixture writes before query measurement; the final 12-page fixture retained constraints/triggers and its pagination suite completed in about 22 seconds. Browser checks covered independent organization/incident pages, filter reset, reload/back navigation, all six tabs, HTML/Flight secret exclusion and ordinary-account denial. Application/test TypeScript, focused zero-warning ESLint, formatting and diff checks passed. Counts/page reads use separate statements and concurrent writes may move offset rows; refresh reconciles them. No production database/provider mutation, migration or new environment key is required. See `docs/ADMIN_ORGANIZATION_DETAIL.md`.

### PO-025 — Organization and billing plan filters do not include custom plans

**P2 · Source confirmed.**

The plan editor permits new plan codes, but organization and subscription tables hardcode filter choices to free/starter/professional/enterprise. An operator can create or clone another plan and then cannot select it in these filters. A custom code supplied manually in the URL is not an adequate UI workflow.

**Fix direction:** supply filter options from the plan catalog, with a deliberate policy for retired plans that still have subscribers. Keep the filter choices consistent with plan-management and billing assignment controls.

**References:** `components/admin/organizations/OrganizationsTable.tsx:37`, `components/admin/billing/SubscriptionsTable.tsx`, `schemas/admin/plans.ts`.

**Remediation — completed December 15, 2026:** Organizations and Billing now receive shared catalog-backed plan filter choices from a narrow server projection. Every catalog plan is filterable, including custom/cloned offers and retired plans with or without subscribers. Labels show both name/code and mark retired entries, so duplicate names are distinguishable. Filter values remain stable plan codes. Billing assignment options are produced from the same catalog using active plans only and database IDs; the existing current-inactive placeholder and backend assignment guards are preserved. No prices, Stripe metadata or feature-limit records are added to filter-choice props. The shared selector encodes internal option values so a valid custom code such as `__all__` does not collide with its All choice; external callbacks/URLs retain raw values.

The organization filter now runs in a correlated current-subscription SQL predicate before both count and limit/offset, replacing the incorrect post-page JavaScript filter. Filtered totals and pages cover the full matching dataset, with historical assignments, other organizations and deleted workspaces excluded. Billing retains its SQL plan predicate. Both lists use ID tie breakers; search/status combinations remain intact, and changing/clearing a plan resets only pagination. Workspaces without a current plan display No plan instead of implying a Free assignment.

Validation: **50 real PostgreSQL tests across two suites, 29 unit tests across five suites and three isolated Chromium workflows passed**. Cases cover custom/retired/unused catalog entries, duplicate labels, code-versus-ID values, renamed/retired catalog refresh, privacy projection, full-dataset counts and page continuity, current-versus-historical assignments, deleted/no-plan/free workspaces, combined and unknown filters, clearing/page reset and reserved internal values. Existing assignment/cancellation transaction and dialog regressions also passed with synthetic provider responses. Chromium selected real custom/retired options on both screens, verified 25 matching subscribers across two pages, preserved selections on reload, exercised `__all__` independently of All, checked active-only replacement options and canceled dialog drafts; the filter workflows sent zero billing mutations. The browser helper waits for committed server counts and popover close animations before subsequent interaction. Application/test TypeScript, focused zero-warning ESLint, formatting and diff checks passed. Only disposable synthetic data was used; no real role, subscription, payment or provider configuration was changed. No migration or new environment key is required. See `docs/ADMIN_PLAN_FILTERS.md`.

## Evidence and verification limits

Review helpers and detailed, local-only evidence are under ignored directory `test-results/platform-owner-review/`. Relevant artifacts include `account-evidence.json`, `nojs-evidence.json`, `isolated-browser-evidence.json`, `completion-evidence.json` and the follow-up `dialog-evidence.json`. Screenshots contain synthetic data or the redacted account-recovery screen. These local artifacts are not automatically published with this report.

The review used headless Chromium at 1440×1000 and a 390×844 mobile viewport. All **17 distinct admin navigation routes** and **three organization/user detail routes** returned HTTP 200 in the synthetic fixture. That is route/render coverage, not a statement that those pages are defect-free. The browser also recorded the real-account sign-in/recovery behavior and authorization denials described above.

| Area                                          | Browser coverage                                                            | Limits / associated findings                                                                            |
| --------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Sign-in and account identity                  | Real login; independent read-only database flags; synthetic admin login     | PO-001, PO-002, PO-003, PO-018; no MFA challenge/recovery exercised                                     |
| Dashboard `/admin`                            | Populated overview and KPI values                                           | MRR inconsistency reproduced, PO-008                                                                    |
| Organizations `/admin/organizations`          | Populated list, search URL update, mobile geometry, collapsed navigation    | PO-011–PO-013; empty-state text assertion remained inconclusive and is not reported as a product defect |
| Users `/admin/users`                          | Populated list and action/accessibility inspection                          | No real account deletion or session revocation                                                          |
| Billing `/admin/billing`                      | Mixed monthly/yearly rows, revenue totals, current-plan dialog              | Blank visible combobox reproduced; no successful billing mutation/provider call                         |
| Plans `/admin/plans`                          | Populated catalog, create dialog, invalid negative price                    | Submission stays open with no field error/invalid marker, PO-009                                        |
| Audit `/admin/audit-logs`                     | Route and empty state; query/mutation-log source review                     | Platform-audit visibility gap, PO-015; export content not certified                                     |
| Analytics `/admin/analytics`                  | KPI/chart route render with synthetic subscriptions                         | No historical revenue accuracy or production performance certification                                  |
| Support `/admin/support`                      | Route and empty state                                                       | Ticket reply/assignment and notifications not exercised                                                 |
| Contact forms `/admin/contact-submissions`    | Route and empty state                                                       | Processing/spam mutations not exercised                                                                 |
| Invitations `/admin/invitations`              | Route and empty state                                                       | Resend/revoke and delivered emails not exercised                                                        |
| API keys `/admin/api-keys`                    | Populated list, absent creation/guidance controls, destructive-action click | DELETE was observed and aborted before transmission; no key was deleted or created                      |
| Webhooks `/admin/webhooks`                    | Route/empty state; action source review                                     | Provider delivery/deactivate/delete not executed                                                        |
| Deliveries `/admin/webhook-deliveries`        | Route and empty state                                                       | Replay and external receiver behavior not executed                                                      |
| Stripe events `/admin/billing-webhook-events` | Route and empty state                                                       | Replay, provider ordering and money movement not executed                                               |
| Feature flags `/admin/feature-flags`          | Catalog route render                                                        | Global/per-organization changes not executed                                                            |
| Components `/admin/status/components`         | Populated list, blank create validation, editor numeric clearing            | Zero-on-clear and missing errors reproduced; no probes/configuration changes saved                      |
| Incidents `/admin/status/incidents`           | Route/empty sections, blank incident form                                   | Only affected-component validation appears; no incident/email created                                   |
| Organization detail                           | Normal and SSO organization detail pages                                    | Synthetic SSO secret found in response, PO-017; other tabs not exhaustively exercised                   |
| User detail                                   | Synthetic owner profile/detail page                                         | No password, MFA, deletion or session mutations                                                         |
| Subscription recovery `/plans`                | Real canceled-account screen and available controls                         | Trial no-op established from source, not a live billing mutation                                        |

Initial browser interactions sometimes occurred before hydration and produced helper timeouts. The affected billing, plan, component and incident checks were repeated after waiting for client readiness and produced the concrete results above. Those initial locator/timeouts are retained in the evidence and are **not** additional application findings. The independently reproduced native GET sign-in fallback and React hydration warnings are actual findings.

Cold development compilation times are not production latency measurements. Firefox/Safari, a formal WCAG audit, high-volume load, real provider failure/reconciliation, complete CRUD behavior and every role/plan combination remain outside this review. Source-only findings still require isolated mutation/provider regression tests as they are fixed. During the original review, no broad unit suite was rerun because application source code was not changed; subsequent remediation checks are recorded per issue above.

The isolated application and PostgreSQL services were stopped after verification. The real account's platform role and subscription were left unchanged. Only this report is intended as a new tracked deliverable; review helpers/evidence remain ignored, and the pre-existing `.env.example` edits were preserved.

## Recommended repair order and monitoring-key route

1. Fix sign-in query-string submission, probe secret/network boundaries, and secret-bearing client DTOs.
2. Confirm the intended platform-admin identity and deployment database; retain role separation and add the missing privileged account-security flow.
3. Correct billing cancellation semantics, selected-plan initialization, audit reasons/visibility, and MRR calculations.
4. Correct validation, numeric clearing, action accessibility, confirmations, mobile navigation and read-only status diagnostics.
5. For the real monitoring key, use an eligible organization with a legitimate active subscription and an organization Owner/Admin account. Complete the currently supported `/settings/api-keys` flow, or implement the explicitly audited admin issuance flow first.

The generated raw key already begins with `cf_`. Set the complete generated value directly as `STATUS_MONITORING_API_KEY`; do not add a second prefix or `Bearer `. The HTTP component must use `X-API-Key` with `authValueEnv` set to `STATUS_MONITORING_API_KEY`. An arbitrary OpenSSL string is not a registered ClientFlow API key. Key creation, Vercel environment changes, deployment and live probe validation remain separate actions and were not performed in this review.
