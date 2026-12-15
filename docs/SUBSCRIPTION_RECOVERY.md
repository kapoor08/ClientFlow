# Subscription recovery and trial admission

The `/plans` page distinguishes a new workspace, an expired local trial, a canceled subscription, provider-managed payment recovery and other subscription history. It reads the current subscription and whether any historical subscription exists before deciding which controls to show. A missing current pointer does not make a previously subscribed workspace eligible for a repeat trial.

## Available actions

- A workspace with no subscription history may start its first local trial if the active `free` catalog plan permits it. The duration is the free plan's `trialDays`; a null value retains the existing 14-day default, and zero/inactive/missing free plans disable admission. The UI uses the configured duration rather than promising 14 days unconditionally.
- Canceled subscriptions and expired local trials cannot start another trial. Workspace billing managers can continue to paid checkout when there is no provider-managed subscription requiring recovery. Paid-plan buttons say **Continue to checkout**; they do not advertise a trial that checkout does not grant.
- An existing nonterminal Stripe subscription, including payment failure, directs billing managers to **Manage existing billing** rather than creating a second subscription. An already accessible paid subscription likewise cannot create another checkout through this endpoint. An active local free trial can still upgrade to a paid plan through checkout. The existing Billing/portal flow manages provider payment and subscription changes.
- Ordinary members can see the recovery explanation but cannot invoke billing operations. Both APIs independently retain the billing session policy and require the verified workspace context's billing-management permission. No organization ID from a request body determines the mutation target.
- Custom-price/enterprise catalog entries retain the existing Contact Sales action. Inactive/missing catalog plans and the local free plan cannot be purchased through an environment-price fallback alone; checkout requires an active catalog row and an available Stripe price.

Checkout starts a provider checkout session; it does not reactivate a canceled database row or grant paid access locally. The existing verified webhook/subscription lifecycle remains authoritative. Provider checkout/portal configuration, price IDs and verified webhook processing must be operational for a real purchase. No real payment or provider checkout was performed during verification.

## Trial endpoint contract

`POST /api/billing/trial` returns `{ "ok": true, "hasAccess": true }` only after creating an accessible first trial, or for an idempotent retry while the original local free trial still grants access. The UI requires both fields before navigating. An unavailable repeat trial returns HTTP 409 with `TRIAL_INELIGIBLE`; it never reports a successful no-op for a canceled or expired subscription. Rejected or ambiguous responses keep the user on the page with an error.

First-trial creation runs through `dbForTenant` in one transaction: lock the organization row, inspect history in the following statement, then create the subscription and current pointer together using a data-modifying CTE. Concurrent trial requests serialize; retries see the committed trial rather than inserting another. If pointer creation fails, the subscription insert rolls back too. This coordinates trial requests with each other; it does not claim a distributed transaction with Stripe or every independent billing writer. Existing constraints still protect conflicting current pointers. No repeat trial is granted to repair a broken pointer or canceled subscription.

Controls remain disabled until client hydration, and a synchronous request lock prevents repeated clicks during an in-flight UI operation. API authorization and database admission remain independent of UI state. Stale eligibility is rechecked by the trial transaction.

## Verification and rollout

Focused UI/API tests cover recovery choices, permissions, confirmed-access navigation, explicit trial ineligibility and checkout catalog/metadata boundaries. Disposable PostgreSQL tests cover current/history eligibility, configured duration, concurrent admission, safe retry, disabled trials, and rollback when pointer creation fails. The isolated browser test uses a canceled synthetic workspace and a new synthetic workspace to verify the canceled account stays on `/plans` without a trial offer, direct repeat-trial calls receive 409, and a real first-trial click returns confirmed access and reaches the dashboard.

No schema migration, new environment variable or cron job is required. This does not change existing real subscriptions or resolve PO-002's account configuration by granting access.

## Account switching on access-gated screens (PO-023)

The recovery page shows the signed-in email and current workspace name above billing choices, with a named Sign out and switch account button. The action remains available to ordinary members and when the plan catalog is empty. The onboarding layout provides the same account indicator on every setup step, including before workspace creation. Authenticated IP-blocked and unauthorized screens also provide account switching; anonymous visitors retain their sign-in link without an invented identity.

`components/auth/AccountAccessControls.tsx` uses the shared `signOutAndNavigate` boundary with a fixed `/auth/sign-in` destination. It retires private query caches and streams before changing cookies and uses a fresh document navigation after confirmed logout or an already-expired session. It does not delete memberships, complete setup, reactivate subscriptions, grant platform access, or create an API key. The next account must authenticate and satisfy its own role/MFA policies normally.

The button waits for hydration and locks repeated activation. On the recovery page, account switching and billing requests disable one another. A confirmed logout denial restores a fresh query scope and permits retry; a safe toast survives that remount. Provider error details are not displayed. Ambiguous network/session failures keep the shared helper's authoritative document reload behavior rather than claiming sign-out succeeded. The control does not depend on billing permissions or a workspace query provider.

Focused tests cover server account labels, anonymous access-denied fallbacks, workspace-free onboarding, member/empty-catalog recovery, keyboard activation, duplicate requests, pending billing controls and sanitized retry errors. Existing shared logout regressions verify cache/stream retirement. The isolated browser checks exercise a failed sign-out followed by a successful canceled-account switch to platform administration with MFA, and onboarding sign-out without invoking setup Server Actions. Only synthetic local accounts are used.
