# Operations entry runbook

Reviewed 2026-12-11. Use this entry point and the linked maintained policies; the older local deployment draft is not the current migration/release procedure. This document describes what operators must verify, not work automatically performed by documentation checks.

## Environment and local setup

Use the repository lockfile with `npm ci`, an isolated development database and the configuration described in `.env.example`. On a fresh clone, create an ignored local `.env` file from the example and fill values privately; never overwrite an existing environment file. Verify `git check-ignore .env` before adding credentials. Do not assume another environment filename is ignored. Provider signing keys/certificates belong in the separate protected desktop release environment, not public variables or app documentation.

```sh
npm ci
npm run typecheck
npm test
npm run dev
```

Local and production provider behavior is not uniformly “optional and silently skipped.” In particular, production rate limiting fails closed. See [Redis resilience](REDIS_RESILIENCE.md), [sign-in protection](SIGN_IN_PROTECTION.md), [CSP deployment](DEPLOYMENT_CSP.md) and [outbound networking](OUTBOUND_NETWORK_POLICY.md). Configure each feature's actual environment requirements before enabling it.

## Database changes

Use reviewed migrations, with the intended database credentials verified privately:

```sh
npm run db:check
npm run db:migrate
```

Back up/check restore procedures and review data/constraint compatibility before a production change. `db:push`, fresh schema generation, auth regeneration and seed scripts are not automatic substitutes for reviewed production migrations. Run only the seeds required for the intended environment, and never point fixture/test setup at production accounts. See [database transactions](DATABASE_TRANSACTIONS.md), [business invariants](DATABASE_BUSINESS_INVARIANTS.md) and the migration-specific guide linked from the [index](README.md).

`scripts/vercel-build.mjs` is build-only in every environment. Production upgrades use the separately approved expand-only [database release gate](DATABASE_RELEASES.md), after verification/build and recovery/compatibility review. Configure provider promotion controls and separate runtime/build/migration roles; workflow source alone does not change those hosted settings. Do not infer migration state from a successful build. A schema/code rollback is not an automatic data rollback. Manual migration requests use `npm run db:migrate`.

## Runtime and recovery

The same disposable CI PostgreSQL job also tests the application's actual Neon HTTP client and schema through production transaction, tenant and concurrent mutation helpers. See [real-client database gate](DATABASE_TRANSACTIONS.md#real-client-database-gate-cf-084) for isolation, commands and evidence limits; the unit-test database substitutes remain confined to the unit config.

CI also runs a disposable PostgreSQL 17 migration smoke job using the installed Neon WebSocket migration driver. It executes fresh history, a populated historical upgrade and a rejected-upgrade/retry drill; see [migration compatibility checks](DATABASE_RELEASES.md#executable-migration-compatibility-gate-cf-083) for scope and local reproduction. `drizzle-kit check` remains a metadata check and is not a substitute for these executions. The smoke job uses owned local test databases and never uses application database credentials.

| Area                    | Required checks / maintained guide                                                                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Health / admission      | Confirm deployed health and application access behavior, Redis configuration and failure/recovery signals; see [Redis](REDIS_RESILIENCE.md) and [API rate limits](API_RATE_LIMITS.md).                                                                                                                 |
| Scheduling              | Verify the external scheduler is actually calling authorized deployed cron routes. `vercel.json` function durations and a route file do not establish an active schedule. Review route authentication before scheduling.                                                                               |
| Billing                 | Reconcile receipts, execution leases, pending/uncertain effects and provider state; see [execution/recovery](BILLING_EVENT_EXECUTION.md), [ordering](BILLING_EVENT_ORDERING.md) and [invoice identity](PROVIDER_INVOICE_IDENTITY.md). Never blindly replay an uncertain money-related provider action. |
| Files / quotas          | Monitor upload reservations, cleanup receipts and provider reconciliation; see [upload bounds](BOUNDED_UPLOADS.md), [storage](STORAGE_LIFECYCLE.md) and [quota admission](QUOTA_ADMISSION.md).                                                                                                         |
| Accounts / privacy      | Review account erasure outcomes, membership/workspace suspension and manual provider retention decisions; see [account erasure](ACCOUNT_ERASURE.md) and [export scope](PERSONAL_DATA_EXPORT.md). Account deletion is not subscription cancellation or universal provider deletion.                     |
| Incidents / diagnostics | Use request UUIDs and reviewed counters/enums. Keep tokens, provider payloads and private browser artifacts out of logs/issues; see [logging](LOGGING_PRIVACY.md) and [browser state](BROWSER_AUTH_STATE.md).                                                                                          |
| Desktop releases        | Follow [artifact](DESKTOP_ARTIFACTS.md) and [signing](DESKTOP_SIGNING.md) gates, including native install/upgrade/uninstall and published-hash checks. Current pending native verification is a release blocker, not a passing local test.                                                             |

Use the [issue register](../CLIENTFLOW_PRODUCTION_ISSUES.md) to distinguish code changes from unperformed native/provider/deployment checks. No aggregate readiness percentage replaces environment-specific evidence. Re-run focused verification after a relevant change; record failed, skipped and external checks explicitly. Do not share private production output in the public docs.

## Release, scheduler and recovery evidence (CF-093)

**Current hosted state: unverified.** No local Vercel project link or connected
scheduler/backup account was available for this review. That does not establish
that a deployment, external scheduler or backup is absent. Source inventory and
synthetic drills are separate from provider-account verification. No production
schedule was created, enabled, disabled or invoked by this change.

### Source inventory and scheduler review

[The cron catalog](../config/cron-jobs.json) lists all 14 HTTP jobs, their proposed
UTC schedules, maximum acceptable observation gaps, runtime limits, purpose and
responsible **role**. A role is not a verified named operator. Existing time-of-day
comments are preserved where specified; newly explicit times are operating intent
to review, not evidence of active scheduling. `vercel.json` now covers runtime
limits for every catalog route. Account plan limits and deployed configuration
still need verification.

```sh
npm run ops:check
npm run ops:template
npm run ops:readiness -- test-results/operations/environment.example.json
```

`ops:check` verifies route/catalog completeness, actual exported POST handlers and
GET aliases, authentication before work, Vercel runtime-limit alignment and all
three scheduled Inngest alternatives. It is a blocking source check in CI.
`ops:template` creates a new pending-only, nonsecret template under ignored
`test-results/operations/`; it refuses to overwrite an existing file. Copy/fill it
privately with evidence references. A blank template intentionally fails readiness.
The checker does not fetch account settings or turn an operator assertion into
independent provider verification.

Use authenticated **POST** for the HTTP scheduler: all routes support it; many
do not support GET. Configure `Authorization: Bearer <CRON_SECRET>` through the
scheduler's private secret/header facility. Confirm no secret returns 503,
incorrect credentials return 401, and the correct credentials reach only the
intended deployment. Never put a token in a URL or public workflow input.
Vercel still documents [cron jobs](https://vercel.com/docs/schedules/cron-jobs);
the missing `crons` entry here is not evidence that Vercel removed that feature or
that an external scheduler is absent. Do not add a Vercel GET schedule for a
POST-only handler without a reviewed compatibility change.

Email heartbeat success has two stages. A response with `delivery: "queued"`,
`sent: 0` and `queued: 1` establishes queue submission only. Check the matching
Production Inngest event and `send-email` function run; sync the app to the final
canonical `https://www.client-flow.in/api/inngest` endpoint after origin or key
changes. Event and signing keys must belong to that environment. Existing events
in another environment are not moved by changing keys. Provider acceptance is
reported as `delivery: "provider_accepted"`; suppressed, opted-out or unconfigured
sends fail the heartbeat instead of claiming a send. The worker preserves skipped
outcomes. Actual accepted sends await the best-effort health-signal write before
returning; recording failures remain logged as `status.signal.bump_failed` without
failing an already accepted business email. Provider acceptance is not inbox
delivery. A status probe reads the stored signal and does not send heartbeat mail.
Validate recovery after a new scheduled heartbeat completes, not just a deployment
or queue acknowledgement. Keep the actual heartbeat cadence below the configured
signal freshness limit; the source daily default still requires an explicit
operator-reviewed cadence/TTL alignment.

| Work                                                        | Expected invocation intent                                  | Primary owner role            |
| ----------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------- |
| Analytics, expirations, housekeeping, task notices, dunning | Daily, at catalog UTC times                                 | Platform / billing operations |
| Usage and monthly analytics                                 | First of each month                                         | Platform operations           |
| Payment-method notices                                      | Weekly                                                      | Billing operations            |
| Support SLA sweep                                           | Hourly                                                      | Support operations            |
| Status probes and domain outbox                             | Every minute                                                | Platform operations           |
| Billing recovery and upload cleanup                         | Every five minutes                                          | Billing / platform operations |
| Status history rollup                                       | Daily                                                       | Platform operations           |
| Email status heartbeat                                      | Current daily handler intent; freshness policy needs review | Platform operations           |

Billing recovery, upload cleanup and domain delivery also have registered Inngest
schedules. Choose and record the active primary/fallback arrangement; a source
registration is not proof of hosted registration or successful execution. Verify
`/api/inngest`, deployed function IDs, cadence, signing/event key references and
actual histories. If both paths are enabled, confirm their overlapping execution
behavior and capacity; database claims do not make every unrelated cron idempotent.

**Known heartbeat mismatch:** the daily heartbeat handler describes keeping a
signal fresh whose default stale window can be 30 minutes. A daily heartbeat alone
cannot meet that freshness window. Decide explicitly whether to increase heartbeat
frequency, adjust the monitored signal TTL, or disable that signal/heartbeat with
a separately reviewed operating policy. Update the catalog/evidence accordingly.
The readiness checker rejects a configured heartbeat TTL shorter than the catalog
maximum gap; it does not silently send more emails or change monitoring settings.
The optional heartbeat can instead record `enabled: false`, `disabledReviewed:
true`, `signalMonitoringDisabled: true` and a `disableReasonRef`, with the same
current owner/review evidence. This exception does not disable any other job.

Do not treat HTTP 200 alone as success. Several handlers return per-subtask
`"error"` values, failure counters or skipped-provider results in successful HTTP
responses. `classifyCronResult` distinguishes succeeded, partial, skipped and
failed outcomes for drills and operator tooling. Configure your scheduler/monitor
to inspect the outcome, and test provider-disabled and partial-failure behavior.
Existing runtime response contracts are retained. All 14 reviewed cron IDs now
survive structured-log redaction; arbitrary labels remain excluded.

For every active job, privately record provider/account/project and scheduler ID,
exact deployment target/source SHA, method, timezone, cadence, owner, retry and
overlap policy, maximum runtime, last success, backlog/lease state and the alert
destination. Test both failed-run and **missed-run** delivery to the responsible
operator. A process cannot log that it was never scheduled. A log line or an
unverified channel ID is not a delivered alert. Independent outage detection and
communication remain the separate CF-094 scope.

### Private readiness record

The template has 19 evidence records plus the environment/source identity check.
Each verified record needs `owner`, `verifiedAt` and a nonsecret `evidenceRef`.
References are short identifiers, not URLs, credential values or provider payloads.
The command prints counts only, never the supplied record. Required `details` are:

| Record              | Required evidence fields                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `release`           | `sourceSha`, `provider`, `deploymentRef`, `ready: true`, `promotionControlled: true`, `rollbackRef`                                                                                                                                                                                                                                                                                                                                |
| `secrets`           | `names` containing core DB/auth/Redis/cron references, `featureProviderReview: true`, `rotationVerified: true`, `leastPrivilegeVerified: true`, `secretStoreRef`; Inngest paths additionally require both key names                                                                                                                                                                                                                |
| `alerts`            | `failureDelivered: true`, `missedRunDelivered: true`, `destinationRef`                                                                                                                                                                                                                                                                                                                                                             |
| `backups`           | `provider`, `backupRef`, `encrypted: true`, positive `retentionHours`, `rpoSeconds`, `rtoSeconds`, `latestBackupAt`, `restoreCompletedAt`, measured `observedRpoSeconds` / `observedRtoSeconds`, `integrityVerified: true`, `scopes` including database, object-storage and secrets-and-config                                                                                                                                     |
| `drills`            | `cronPassed: true`, `restorePassed: true`, `sourceSha`, `completedAt`                                                                                                                                                                                                                                                                                                                                                              |
| `schedule/<job-id>` | `enabled: true`, `provider: http` or a registered `inngest` alternative, catalog `cron`, `timezone: UTC`, `scheduleRef`, `bodyChecked: true`, `lastOutcome: succeeded`, `unauthorizedDenied: true`, `missedRunAlertDelivered: true`, `failureAlertDelivered: true`, `successfulInvocationAt`; HTTP requires `method: POST`, Inngest requires `functionId`; enabled heartbeat requires `recipientRef` and `signalStaleAfterSeconds` |

Use actual environment-specific RPO/RTO objectives agreed by the responsible
owner; this repository does not invent a passing production objective. Review
feature-specific email, billing, storage, webhook, challenge, SSO and desktop
secret references against `.env.example` and enabled features. Never copy values
into this record. Verify runtime/build/migration/backup roles, rotation/revocation
and restore access to the secret store separately.

Evidence must match the checked-out SHA and a clean checkout. Most verification
records expire after seven days; backup freshness is bounded by the chosen RPO,
restore evidence by 30 days, and job success by the catalog gap. Measured recovery
time/data-loss must fit the recorded objectives. Missing, stale, inconsistent or
unknown evidence fails. Exit codes are 0 for a complete operator record on a clean
checkout, 1 for pending checks and 2 for invalid/unavailable input. Even exit 0
reports `liveAccountVerifiedByTool: false`: references are review evidence, not
authenticated attestations. This offline tool does not automatically approve the
protected production migration/release workflow; attach the private review to its
existing operator approval process.

### Isolated cron and dump/restore drill

CI's disposable PostgreSQL job now runs `npm run ops:drill`. For local execution,
explicitly set `CLIENTFLOW_OPERATIONS_DRILL=1`, provide a localhost PostgreSQL
service using the fixture credentials from the database guide and compatible
`pg_dump`/`pg_restore` clients. `CLIENTFLOW_OPERATIONS_DB_PORT` selects only a
validated local port. CI uses the exact PostgreSQL 17 service container's tools
through `CLIENTFLOW_OPERATIONS_PG_CONTAINER`; arbitrary command/container input
is rejected. The local PostgreSQL preflight has a two-second deadline.

The runner reuses the existing owned-database harness. It creates a random local
database, applies migration history through **`npm run db:migrate`** with the owned
configuration, and seeds synthetic records. No application database URL, `.env`,
provider credentials or operator-supplied backup is selected.

The real-housekeeping drill verifies unauthorized denial before mutation, expired
session deletion, safe repetition and observation of thrown/partial failures.
The real Neon HTTP client/schema and PostgreSQL execute the SQL. Stripe and logger
boundaries are mocked; this does not test live provider delivery or all cron jobs'
business behavior. Unit inventory tests separately cover every route's auth-first
structure and alias handling.

The recovery drill creates a PostgreSQL custom-format dump, checks its magic and
SHA-256, writes and rereads the archive, rejects a deliberately corrupted copy,
and restores into a **second freshly created owned database**. `pg_restore` uses
exit-on-error and clean/if-exists only against that new target, never an existing
operator database. It compares table-row fingerprints, columns/defaults,
constraints, indexes, functions, triggers and sequence state, including the
migration ledger. A deliberate post-backup write must be absent after restoration;
recovery does not invent writes after its checkpoint. See PostgreSQL's
[dump](https://www.postgresql.org/docs/17/app-pgdump.html) and
[restore](https://www.postgresql.org/docs/17/app-pgrestore.html) semantics.

Normal teardown drops only the two generated databases and removes the owned
archive directory. After abrupt termination, investigate any exact owned fixture
left behind; never run a wildcard database cleanup. The binary archive, source
rows and database diagnostics are not uploaded. CI retains only
`test-results/operations/drill-summary.json` for 14 days. Failure/unavailability
produces `passed: false`; no prior successful summary is reused. Successful
synthetic elapsed times are **not** production RPO/RTO, PITR, retention, encryption,
object-store recovery, regional failover or provider-account verification.

For the actual hosted restore rehearsal, use a quarantined target and current
provider instructions; verify backup/PITR retention, encryption/key availability,
roles, migration ledger, business invariants and representative application reads
and writes. Recover object storage and configuration as well as database rows.
Fence schedulers, delivery workers, payment actions and email/webhook dispatch
before reopening traffic. Reconcile provider state, post-checkpoint transactions,
deletion requests/tombstones and retention obligations before resuming work.
Record observed end-to-end RPO/RTO, integrity checks, approvals and restore owner.
Do not point a synthetic CI restore at live billing or customer data.

## Independent outage detection and emergency communication (CF-094)

The application status routes, status records and internal probes still share
the application/database failure domain. CF-094 adds a separate GitHub-hosted
probe and a standalone static emergency page. Neither requires the app to build,
its database, installed app dependencies, auth, application email or its cron
scheduler. This is a proportionate fallback for this repository, not a claim that
the built-in status service has moved to independent infrastructure.

**Activation and hosted delivery remain unverified.** The scheduled probe is
disabled until explicitly configured. No site was published, workflow dispatched,
live application probed or real notification sent while implementing this change.

### Configure independent hosting first

Publish only `emergency-status/index.html` on a static host independent of the
application runtime and database. A dedicated GitHub Pages repository/branch is
one option; see [GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site).
Do not publish the app root, `.env`, operator evidence, logs or test results.
Review DNS, provider/account, certificates and the operator's ability to publish
updates while the application host and database are unavailable. Different
hostnames alone do not prove different infrastructure.

The page is plain HTML/CSS with system fonts, no scripts, remote assets, API,
analytics, login or email dependency. It starts with **Service status: not
verified**, never a fabricated healthy state. Operators publish dated UTC incident
updates, affected services, current action and the next update time directly to
the independent host. Preserve the `data-clientflow-emergency="1"` marker. Probe
reachability of this page does not establish whether its operator update is fresh.
Review stale manual updates explicitly; do not leave a stale all-clear message.

Set public `NEXT_PUBLIC_EMERGENCY_STATUS_URL` to that verified HTTPS address and
rebuild the application. The status footer and its error boundary link to it;
invalid, credential-bearing, query/fragment, private-host and known same-service
links are omitted. The boundary uses the installed Next version's `retry()`
contract, hides exception details and does not query the database. If the entire
app host is down, its error boundary cannot run: distribute/bookmark the
independent address beforehand.

### Enable the external probe separately

Configure these **repository variables**, not application secrets:

| Variable                                 | Value                                                             |
| ---------------------------------------- | ----------------------------------------------------------------- |
| `CLIENTFLOW_EXTERNAL_MONITOR_ENABLED`    | `1`, only after host and recipient review                         |
| `CLIENTFLOW_MONITOR_ORIGIN`              | Canonical public HTTPS app origin, without path/query/credentials |
| `CLIENTFLOW_MONITOR_FALLBACK_URL`        | Independently hosted emergency page URL                           |
| `CLIENTFLOW_MONITOR_INDEPENDENCE_REVIEW` | Short nonsecret reference to the host/owner review                |

`.github/workflows/external-monitor.yml` runs independently on the default branch
at minutes 7, 17, 27, 37, 47 and 57, or on manual dispatch. Its three-minute job
installs no npm dependencies and has read-only repository permissions. It is not
dependent on a successful app build/deployment or application cron execution.
An absent enable variable skips the job; a skipped/green workflow is not an active
monitor or healthy-service result.

The runner checks root-page HTTP/HTML reachability and `/api/health` twice, one
second apart, then checks the independent page. Readiness requires HTTP 200,
JSON `status: ok`, `db: ok` and a timestamp within five minutes of the probe clock.
The API itself returns 503 within three seconds of a stalled database read; this
response deadline does not cancel an already started SQL request. Middleware or
other dependency failures can also prevent readiness; the probe does not diagnose
every underlying cause. Two successful rounds report reachable, mixed results
report intermittent, and no successful round reports unavailable. Reachability
does not certify all authenticated or business flows.

Public HTTPS hostnames only are accepted. DNS answers are checked against the
shared IPv4/IPv6 public-address policy and the chosen address is pinned to the
TLS-verified request. Mixed/private DNS, redirects, unexpected content and invalid
readiness cannot turn into a clean result. DNS is bounded, requests have a
10-second deadline, headers are bounded and bodies are capped at 64 KiB. No
cookies, bearer tokens, proxy configuration or app/provider credentials are sent.
Reported state contains timestamps, booleans and enums, never raw responses,
URLs or transport exception messages.

```sh
npm run monitor:drill
# Only after the reviewed environment above is configured:
npm run monitor:external
```

The production runner takes no target/authentication CLI overrides. Exit 0 means
both rounds and the communication page were reachable; 1 requires attention for
outage/intermittency or loss of the fallback; 2 means configuration/execution
could not establish a valid result. Each run clears previous output and writes a
fresh report to ignored `test-results/external-monitor/report.json`. CI retains
only that report for 14 days. It is a point-in-time observation, not a durable
public incident ledger or promise that the next scheduled probe will run.

### Independent notification and incident procedure

Failed workflow runs are the baseline notification path, outside the app's
Resend/EmailJS, DB and subscription system. Configure a named owner and backup
with appropriate [GitHub Actions notification settings](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs),
and verify a delivered failure notification, acknowledgment and public update.
Scheduled-run recipients depend on GitHub's actor/notification rules; a red run
alone is not proof that anyone received an alert. The tool always reports
`notificationDeliveryVerified: false` rather than claiming delivery.

After an outage signal: acknowledge through the independent channel, publish a
UTC investigation update on the static host, investigate application/DB/provider
health using private diagnostics, and post timed progress updates. Announce
recovery only after representative reads/writes and independent reachability
checks succeed. Do not promise subscriber email if the app's database or email
delivery system is down.

GitHub schedules can be delayed/dropped and public-repository schedules can be
disabled after inactivity; see [scheduled workflow limits](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).
Track last-run age from a second independent observer where required. This code
cannot notify about a workflow that never ran. GitHub-hosted pages and GitHub
notifications can also share a GitHub outage; select another static/alert provider
if that residual risk exceeds the environment's objectives. Production cadence,
missed-run detection and notification ownership require operator verification.

### What the local drill proves

`monitor:drill` starts separate owned Node processes for a simulated application
and static communication/test-alert receiver, with no ambient application secrets.
Its test-only adapter maps two exact synthetic hostnames to randomly assigned
loopback ports; production flags never enable loopback HTTP. It verifies normal
reachability, a simulated DB-readiness 503, an actual fixture-process shutdown, continued
static-page reachability and two local alert receipts, application recovery and
independent communication loss. Separate unit tests invoke the actual health
handler with rejected and stalled DB calls and exercise the real HTTPS transport
with mocked DNS/socket boundaries. The existing outbound-network regressions
protect the extracted shared address policy; coverage selection includes that
production `.mjs` module.

The drill does not stop a real PostgreSQL server, use a live customer deployment,
publish a status site or verify GitHub/email delivery. It records those limits in
`test-results/external-monitor/drill-report.json`, and stops only its owned child
processes. Complete a supervised hosted outage/delivery exercise before declaring
the deployment's CF-094 operating controls verified.

## Current local drill and remaining launch gates (2026-12-11)

**CF-093 follow-through (2026-12-11): cron outcome fixed and current local recovery verified; hosted acceptance pending.** A provider subtask marked skipped (including housekeeping's Stripe reconciliation) now classifies as partial rather than fully succeeded; top-level whole-job skips and failure precedence are preserved. **37 focused unit tests passed**, including six new classification cases, along with complete test typechecking, source operations inventory, all 32 action references, changed-source/test lint, formatting and scoped whitespace checks. The actual PostgreSQL 17.12 local drill passed both real cron cases (unauthorized cleanup denial, authorized expired-session removal, safe repeat, skipped-provider classification and thrown/partial failure recognition) and native pg_dump/pg_restore using the current 59-entry migration history. Restored schema/data/sequence/function/trigger fingerprints matched across 76 tables and 287 constraints; archive corruption was rejected and a post-checkpoint write was absent after recovery. The 369136-byte synthetic archive took 643 ms to dump and 3714 ms to restore/verify; these fixture measurements are not production RPO/RTO. The blank operator template correctly exits 1 with all 20 checks pending. Private evidence is in test-results/cf093; the owned loopback fixture was stopped and generated databases cleaned. No configured application database, provider settings, scheduler, alert destination, dependency version or deployment changed. Hosted schedules/alerts, actual provider archives/PITR, storage/config recovery and launch recovery objectives still require authenticated provider/operator evidence. See [operations runbook](OPERATIONS_RUNBOOK.md).

The original December 8 local-unavailable observation is superseded by this run and the earlier CF-098 mechanism proof. The current report remains `scope: synthetic-local-only`, `hostedBackupVerified: false`. Source checks and successful local recovery do not fill the 20 environment-specific evidence requirements. The fixture deliberately disables Stripe; its successful cleanup is correctly classified as a partial job, and this does not certify billing-provider reconciliation.

Before launch, use an isolated hosted staging target to establish a protected release/rollback identity, least-privilege secret references, named operators, authenticated schedule histories for every active catalog job, failure/missed-run alert delivery, and recovery from an actual encrypted provider checkpoint. Include object storage and secrets/configuration in recovery, reconcile writes after the checkpoint, and measure representative recovery objectives. Coordinate database roles and promotion controls with CF-053/CF-082. Resolve the documented heartbeat cadence/TTL mismatch before enabling that signal. No external message, heartbeat email, hosted cron invocation or provider mutation was sent by this follow-through.

## CF-094 current probe verification and activation gates (2026-12-11)

**CF-094 follow-through (2026-12-11): probe content validation hardened; hosted acceptance remains pending.** JSON readiness and both HTML surfaces now require an exact case-insensitive media type, allowing charset parameters while rejecting misleading substring matches such as application/jsonp and text/html-malformed. **37 focused tests across three files passed**, including seven new media-type cases, actual readiness handler and emergency UI regressions. Complete test typechecking, changed-source/test ESLint, all 32 action references, formatting and scoped whitespace checks passed. The owned-process drill passed simulated database-readiness failure, actual fixture app-process loss, independent local fallback reachability, two local alert receipts, recovery and fallback-process loss. Disabled configuration exits 2 and cannot produce a healthy report. Source fingerprints were rechecked. Read-only GitHub workflow inventory returned HTTP 200 with no external-monitor workflow registered; repository-variable inspection returned HTTP 403, so hosted enablement could not be verified. No hosting settings, variables, recipient configuration, public page, application database, dependency files or deployment were changed. The drill explicitly retains realDatabaseOutageTested=false and liveNotificationDeliveryVerified=false. Independent publication, reviewed host/recipient ownership, monitor activation, a supervised hosted database-outage/recovery exercise and delivered-alert evidence remain launch requirements. See [operations runbook](OPERATIONS_RUNBOOK.md). No migration is required.

Private sanitized reports are retained under `test-results/cf094/`, including `configuration-audit.json`, `disabled-run.json`, `drill-report.json` and source/check fingerprints. The workflow inventory result establishes only that the reviewed monitor workflow was not listed; it does not inventory third-party monitors. HTTP 403 does not establish that repository variables are absent. The static emergency source remains ready for a reviewed publication, but no independent public URL or hosted operating control is certified by this local check.

Before launch: choose and review the independent host and named primary/backup operators; publish only the standalone emergency page; verify its public marker and update access independently of the app/database; publish the complete reviewed monitor workflow on the default branch; configure the four reviewed repository variables; verify scheduled execution and missed-run observation; and complete a supervised outage, notification, acknowledgment, incident-update and recovery exercise on an isolated hosted staging target. Use only that target for disruption; do not stop the configured shared application/CMS database. Retain nonsecret evidence references and keep live-delivery claims pending until an actual recipient confirms receipt.
