# Billing event execution

CF-027 implemented 2026-11-24. This execution contract covers one Stripe provider/event ID while its receipt is retained. CF-028 separately enforces invoice identity across different events through a unique index and atomic upserts; see `PROVIDER_INVOICE_IDENTITY.md`. CF-029 adds deferred prerequisites, resource claims and ordering; see `BILLING_EVENT_ORDERING.md`.

## Receipt and transaction boundary

The receiver verifies the Stripe signature before storing anything. Receipt uniqueness preserves the first payload, but execution is reserved separately by a conditional update. Live deliveries, admin retries and recovery all use the same processor.

| Receipt state                     | Behavior                                                                                                   |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `pending` / `failed` / `deferred` | Eligible to claim; preparation failures and missing prerequisites can retry                                |
| `processing`                      | Five-minute database-clock lease and random ownership token; active deliveries return 503 with Retry-After |
| Expired `processing`              | Eligible for takeover with a new token                                                                     |
| `completed`                       | Acknowledge duplicate without repeating business writes                                                    |
| `legacy_review`                   | Block automatic execution and admin replay pending reconciliation                                          |

Preparation reads context and builds unexecuted queries and effect intents. It performs no domain writes or notification dispatch. A single Neon HTTP `db.batch` locks and validates the current live claim, applies the billing writes, inserts durable effects, and marks the receipt completed. A stale worker fails its ownership assertion before applying writes. A late failure rolls back the whole batch.

If a submitted batch loses its acknowledgement, the processor retains the claim: it cannot assume rollback. Subsequent delivery reads committed completion, or waits for lease expiry before retrying an uncommitted operation. No interactive HTTP-adapter transaction callback is used.

## Durable effects and delivery limits

Email, analytics and outbound webhook intents are inserted with the billing commit. Next.js `after` attempts dispatch after a successful response, and recovery drains remaining pending work. Each intent has a stable receipt/index ID and an atomic `pending` to `dispatching` claim.

There is at most one automatic outer dispatch attempt per intent. Successful handoff records `dispatched`; this means the existing trigger/queue function returned, not confirmed inbox or receiver delivery. Existing downstream retries, suppression rules and best-effort behavior still apply. This is not an exactly-once external delivery guarantee.

A thrown dispatch, failed completion acknowledgement or expired dispatch lease becomes `uncertain`, with no automatic resend. A crash before sending can also leave an uncertain intent. This conservative choice avoids duplicate sends after an ambiguous outcome, at the cost of operator review and potentially missed notifications. Receipt replay never bypasses this policy.

Nightly receipt retention excludes rows with effects that are not dispatched. Completed receipts with only dispatched effects remain subject to the existing 90-day retention; receipt deletion cascades to their effects. Delivery after receipt expiry can execute again. Uncertain work requires monitoring and explicit resolution rather than indefinite unnoticed retention.

## Recovery and operations

The registered Inngest `billing-event-recovery` function runs every five minutes. When Inngest is unavailable, configure an external scheduler to call GET or POST `/api/cron/billing-events` every five minutes with `Authorization: Bearer <CRON_SECRET>`. The endpoint fails closed without a configured secret. These repository changes do not configure a hosted scheduler or deploy the application.

Each recovery invocation examines up to ten eligible receipts, ordered by fewest attempts then receipt age, and up to ten pending effects. Every candidate must acquire its own claim; concurrent cron/provider/admin workers remain safe. Repeatedly failing work can still require investigation. Monitor the recovery job/cron logs, oldest pending age, expired processing leases, failed receipts and uncertain effects. The admin billing webhook page exposes a Needs attention view and separate pending/uncertain effect counts.

For failed receipts, fix the underlying dependency or preparation error and use the admin retry action. For legacy receipts, first reconcile Stripe event identity against local subscription/invoice state, historical writes and notification/provider records. For uncertain effects, inspect the downstream provider/queue before deciding whether a notification is missing. Record the evidence and any deliberate repair in the operational audit. There is intentionally no force-replay button for completed, active, legacy-review or uncertain work; do not bulk reset states or delete receipts to trigger replay.

## Migration and rollout

Migration `0035_billing_event_execution.sql` adds receipt claim metadata and the effects table. Existing processed receipts become completed. Existing unprocessed receipts become legacy-review because earlier handlers could have committed partial writes. Future inserts default to pending. Apply migrations with `npm run db:migrate` (`npm.cmd` on Windows).

Drain or pause old webhook/admin/recovery writers before a production rollout: old code does not honor claims. Apply the migration before starting the new workers, deploy the new receiver/admin/recovery together, then resume provider delivery and confirm recovery is scheduled. Do not roll back to unfenced writers while processing continues.

The configured database migration was applied on 2026-11-24 using `npm.cmd run db:migrate`. Preflight found only 0035 pending and zero existing receipts. Postflight metadata verification is recorded in the issue register. This is a database migration, not a deployed application rollout or scheduler verification.

## Verification

The 21 CF-027 PostgreSQL integration cases run the actual signed receiver, processor, preparation handlers, admin queries and recovery SQL through Neon HTTP in isolated synthetic schemas. They apply the exact migration there and cover legacy backfill, concurrent duplicates, admin contention, takeover and stale owners, preparation failures, late transaction rollback, lost acknowledgements, durable pending effects, uncertain dispatches, stored payload integrity, signature rejection and billing event variants. Authentication, Stripe reads and external effects are test dependencies; real payments and notifications are not sent.

Eight unit cases enforce preparation/caller boundaries and cron authentication. All 61 transaction integration cases and 2,321 backend/non-TSX regression cases passed. See `DATABASE_TRANSACTIONS.md` for the opt-in integration command and isolation limits.
