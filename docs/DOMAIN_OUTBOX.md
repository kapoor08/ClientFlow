# Durable domain delivery (CF-040)

Client, project, task and file-upload writes now commit their audit records and delivery intents in PostgreSQL. Returning a successful mutation no longer depends on a request staying alive long enough to call providers. Email, in-app notifications, push, Slack, subscribed webhooks and first-project analytics are delivered asynchronously. Delivery delay depends on scheduler cadence and backlog; a successful mutation does not mean a provider has accepted its messages.

CF-041 extends this mechanism to file uploads with migration `0047_file_notification_commit.sql`; see [mutation delivery boundaries](MUTATION_DELIVERY_BOUNDARY.md) for response/retry behavior and deployment order.

## Commit boundary

Migration `0046_domain_outbox.sql` installs capture triggers on clients, projects, tasks, task comments and inserted task assignee links. They capture native database writes too, including v1 creates and writes from other services. Timestamp/order-only updates do not generate events. Global audit records and task activity are inserted inside the mutation transaction; an audit or outbox failure rolls back that transaction. There is no historical event backfill.

`commitDomainMutation` and `commitDomainBatch` set the actor with a transaction-local PostgreSQL setting before the unexecuted writes in the same Neon HTTP batch. New user-attributed writers must use these helpers. Raw/system writes still capture events, with a null actor. Keyed v1 creates retain ownership verification, mutation, actor context and canonical replay response in one batch. Replays do not run the mutation again.

`domain_events` stores a versioned snapshot, event ID, organization, entity, actor and occurrence time. Snapshots contain names/status/reference fields and bounded comment snippets, rather than full client contact records or full comment bodies. `domain_event_heads` retains each entity's last sequence number. `domain_deliveries` stores one stable ID per event/kind/destination. A composite foreign key prevents a delivery from referring to another organization's event. Destination IDs are captured when the mutation commits; current configuration and eligibility are checked when sending. Subscribers created later do not receive historical events.

Task activity uses persisted OLD/NEW values. Assignment replacement retains unchanged membership rows, so promotion/reordering does not create new assignment messages. Status/comment messages target active assignees other than the actor; mentions also allow eligible members who are not assignees. Delivery rechecks current membership, suspension/deletion, task/project availability and assignment. In-app and email preferences are checked at delivery; push retains its existing independent preference behavior. Email suppression and category preferences still apply.

## Scheduler setup

Deploy the application and apply the migration as a coordinated release, with writers quiesced during the cutover. Old application instances that still dispatch directly must be drained before enabling the new worker; running them alongside capture triggers can duplicate messages. Use `npm run db:migrate` (`npm.cmd run db:migrate` on Windows). Do not use schema push.

Configure one production scheduler:

- Register the existing `/api/inngest` application with its event/signing keys. Its `domain-outbox` function runs every minute with concurrency one.
- Alternatively, call `POST /api/cron/domain-outbox` every minute with `Authorization: Bearer <CRON_SECRET>`. Authenticated GET is also supported. An absent secret fails closed with 503; invalid credentials return 401.

The endpoint takes no event, organization or recipient input. The default invocation claims up to five deliveries, checks a 40-second elapsed budget between jobs, and runs bounded retention cleanup. It declares a 60-second Next.js maximum duration; an individual provider call can still consume that window. The internal worker accepts a maximum batch of 20. This is a small-traffic default: monitor backlog and provision sufficient cadence/worker capacity before increasing traffic. Database claims support overlapping workers safely. Scheduling infrastructure is an operator deployment step; adding a source file does not configure a hosted scheduler. Local development also needs a scheduler invocation or registered Inngest development runner.

## Recovery and ordering

Workers claim with `FOR UPDATE SKIP LOCKED`, increment the persisted attempt count and obtain a random claim token with a five-minute lease. A worker that stops leaves its work recoverable after lease expiry. Acknowledgements and failures require the same token and an unexpired lease. Expired owners cannot acknowledge work reclaimed by another worker.

Transient failures return to pending with exponential backoff from 15 seconds, capped at one hour. The twelfth failed/interrupted attempt ends in `dead`. Permanent webhook rejections (4xx except 408/429), blocked destinations and invalid event schemas become dead immediately. Errors stored on delivery rows are generic and do not contain provider responses, webhook secrets or message content.

For a particular entity, kind and destination, a later event waits while an earlier event is pending/processing. Other destinations and entities proceed independently. Dead/skipped rows release that ordering barrier; an operator replay of an old dead row cannot restore the original chronology after later delivery. Event versions remain monotonic across retention cleanup.

In-app insertion and acknowledgement run in one database operation using the delivery ID as the notification ID. Repeated worker invocations cannot create duplicate local notifications. The in-memory notification stream is only a refresh hint; stored notifications are authoritative.

External delivery is **at least once**. A provider can accept a request before the worker stops or loses its acknowledgement. Webhooks include stable event/delivery IDs, version, timestamp, signature and `X-ClientFlow-Delivery`; receivers should deduplicate by delivery ID and handle ordering by entity version. Resend receives a stable SHA-256 idempotency key derived from the delivery ID, subject to its provider retention window. EmailJS, Slack and push can duplicate after ambiguous acceptance. Configuration or recipient changes during retries can change the final destination; provider idempotency cannot provide an unconditional exactly-once guarantee. Delivered means provider acceptance, not inbox arrival. Generic escaped notification email and Slack summaries replace request-time templates/cards for these events.

## Monitoring and operator review

Watch scheduler failures, oldest pending age, expired processing leases, retry volume and dead rows. Cron completion logs include claimed/delivered/skipped/failed/stale counts; a successful drain may still include individual delivery failures. Inspect persisted state as well as HTTP status:

```sql
SELECT kind, state, count(*), min(created_at) AS oldest
FROM domain_deliveries GROUP BY kind, state;

SELECT id, event_id, organization_id, kind, destination_id,
       attempts, last_error, available_at, lease_expires_at
FROM domain_deliveries
WHERE state = 'dead'
   OR (state = 'processing' AND lease_expires_at < clock_timestamp())
ORDER BY created_at LIMIT 100;
```

Review the event, destination ownership, current preferences and provider delivery history before retrying a dead row, especially after ambiguous acceptance. Correct the cause first. A deliberately selected row can be returned to pending with the **same** ID, attempts reset to zero, `available_at=clock_timestamp()`, and `claim_token`, `lease_expires_at`, `completed_at`, `last_error` cleared. This is an operator mutation, not an automatic repair or a public API. Do not bulk-replay unrelated tenants or replay delivered work without reviewing duplicate effects.

Retention deletes at most 500 event payloads per invocation once they are older than 90 days and have no pending/processing deliveries; child delivery rows cascade. Dead rows are retained only until that cutoff, so review them promptly. Audit rows remain under the existing audit policy. Aggregate version heads remain until organization deletion and need capacity monitoring as entities accumulate. Organization deletion cascades outbox data. Existing webhook delivery history has its own retention policy.

This mechanism covers client/project/task mutation side effects, task comments/assignments and, through CF-041, file-upload audit and notifications. File deletion/storage cleanup retains its separate lifecycle. Billing already has a separate durable mechanism. Other domains' legacy dispatchers and status heartbeat/stream hints are not made transactional by this change. No public queue is drained and no real provider sends are performed by the transaction tests.

## Verification

Run `npm test`, `npm run typecheck`, `npm run typecheck:transactions`, and `CLIENTFLOW_TRANSACTION_TESTS=1 npm run test:integration:transactions` with the repository's platform-appropriate environment syntax. PostgreSQL tests create disposable schemas, apply the exact migration there and mock provider boundaries. They exercise atomic rollback, interrupted leases, stale fencing, retry limits, ordering, local deduplication, tenant/member eligibility and v1 replay. Unit tests cover actor batch construction, scheduler authentication and provider idempotency keys. Provider mocks do not establish live infrastructure health or provider-side deduplication guarantees.
