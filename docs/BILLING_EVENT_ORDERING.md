# Billing event ordering and deferred recovery

CF-029 adds resource ownership and ordering to CF-027 receipt fencing and CF-028 invoice identity. Migration 0037 adds `billing_resource_claims`: resource identifiers, an ownership token, a five-minute lease and the last successfully applied event creation time.

## Dependency recovery

Missing local subscription/invoice prerequisites and unavailable plan mappings defer the event. A deferred receipt has no completion timestamp, returns HTTP 503 to Stripe, appears in the admin Needs attention view and remains eligible for shared recovery and admin retry. Failed preparation releases its resource claim without advancing the watermark. A successful prerequisite event can unblock the original stored event without database edits.

An invoice arriving before its subscription waits for subscription creation/reconciliation. A refund arriving before its invoice waits for the invoice. A subscription deletion arriving first retrieves the current subscription from Stripe and can create the canceled local record; absent metadata/plan prerequisites defer it. Stripe read failures also leave uncompleted work. Provider response identities and existing organization ownership must agree before subscription work is staged.

Invoice references accept the installed SDK's `parent.subscription_details.subscription`, expanded subscription objects, legacy top-level references and cached `subscription_item` references. A malformed subscription parent fails processing rather than becoming a standalone-invoice no-op.

Charges without invoice links and invoices without subscription links remain explicit no-ops for this subscription billing integration. Unknown event types remain intentional no-ops. These differ from recognized events with missing referenced prerequisites.

## Ordering boundary

| Resource key                  | Events serialized together                                |
| ----------------------------- | --------------------------------------------------------- |
| `stripe:subscription:<id>`    | Checkout completion and subscription create/update/delete |
| `stripe:invoice:payment:<id>` | Invoice success/failure                                   |
| `stripe:invoice:refund:<id>`  | Invoice-linked cumulative charge refunds                  |

Different event IDs acquire the same resource lease before preparation. The commit batch locks and validates receipt and resource ownership before applying domain queries and effect intents. It advances the watermark and releases the resource claim in the same commit that completes the receipt. Expired tokens cannot commit, including a worker that prepared before another worker took over. Lost batch acknowledgements retain CF-027's conservative lease behavior.

Strictly older events complete as stale no-ops without domain writes or new intents. Payment and refund watermarks are separate: a deferred older refund must still apply after a later payment creates its invoice. Resource watermarks survive receipt retention. They are not bootstrapped from historical completed receipts, since older code could acknowledge events without applying prerequisites.

Stripe creation timestamps have second-level precision. Event IDs are not sortable versions. Subscription events retrieve the current subscription while holding the lease. Checkout also retrieves current state and reuses the local identity. Plan/period/cancellation fields synchronize from that response; current canceled subscriptions cannot be resurrected by old creation payloads.

Same-second invoice events use domain rules: payment/refund states cannot be downgraded by a failure, and refunds retain their greatest cumulative amount. Already paid/refunded invoices add no paid or failure intents on later invoice notifications; non-increasing refunds add no refund intent. Two same-second unpaid failures have no provider-defined total ordering for their metadata. Repeated genuine unpaid failures can still create separate intents. Existing downstream delivery and uncertain-outcome policies remain those documented for CF-027.

Provider subscription commits lock the organization row before subsequent writes. This serializes current-link changes across different Stripe subscription resources and supplies a fresh PostgreSQL statement snapshot after a competing commit. The conditional link update compares subscription start times so an older subscription cannot replace a newer one. Equal start times do not establish a total provider order. Other application writers and future provider/account namespaces need their own coordinated concurrency design.

## Operations and rollout

Apply migration 0037 with `npm run db:migrate` (`npm.cmd` on Windows) before deploying the new workers. Drain old webhook/admin/recovery writers during rollout: old code does not honor resource leases. This change does not deploy the application or configure a hosted scheduler.

Use the existing five-minute Inngest job, or schedule the authenticated `/api/cron/billing-events` endpoint. Recovery includes deferred receipts and remains bounded, ordered by attempts then age. Monitor deferred age, repeated failures, expired claims and job health. Admin retry uses the same processor; it cannot bypass active resource leases or missing prerequisites. Correct missing metadata or plan mappings through normal management, then allow recovery to retry.

Do not reset tokens/watermarks or force completed receipts through the processor to repair history. Previously completed receipts may need explicit reconciliation against Stripe and local state; they are not automatically reopened. Existing duplicate subscription IDs require reconciliation rather than guessing which record owns an identity. Cross-charge refund aggregation and out-of-band admin refund writes remain separate work.

Resource identifiers and watermarks have no automatic purge in this change. Review them under database access and retention policies; deleting a watermark removes stale-event protection. Receipt retention still bounds receipt deduplication, and equal-timestamp replay after receipt deletion is not an unbounded exactly-once guarantee.

## Verification

Integration cases exercise actual signed webhook handlers, leases, batch rollback, admin retry and authenticated recovery against isolated PostgreSQL schemas. Stripe reads, identity and external delivery are test dependencies. Coverage includes invoice-before-subscription, refund-before-invoice, deletion-before-creation, missing provider/plan prerequisites, stale and same-second events, shared checkout/subscription identity, stale worker takeover and competing current-subscription changes.

Verification covered 94 integration cases across runs: an 89-case full run, then all 52 billing cases after the final ordering changes, plus two focused current/expanded SDK-shape cases. The other 40 transaction cases passed in the full run. Backend verification covered 2,324 unique assertions across runs: 2,305 broad-run passes, the 16-test date suite retried after a worker startup timeout, and the updated 21-test billing helper suite (18 existing plus three new cases). No clean single-command full backend or final 94-case run is claimed. Application/integration typechecks, changed-file lint and formatting also passed.

See `DATABASE_TRANSACTIONS.md` for the opt-in command and isolation limits. Tests send no live payments or notifications. Migration application and metadata verification are recorded in the production issue register.
