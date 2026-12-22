# Status freshness and automatic recovery

Public status is based on recorded probes, not a guarantee of every business flow.
Each service now displays its last recorded check separately from its last state
change. Checks older than 180 seconds, invalid timestamps and timestamps more than
five seconds ahead of the server clock cannot establish current availability.
Missing or stale monitoring displays unknown with the last known state retained.
One fresh service cannot conceal another service's stale monitoring. Refreshing
the page reevaluates freshness; there is no background public polling.

The banner shows known outages/degradation/maintenance before unknown monitoring.
An empty monitor configuration or unknown-only services never produce an
all-operational banner. The daily history list explicitly describes resolved
incidents, while open incidents remain in the active section.

## Automatic incident lifecycle

The one-minute scheduler and manual Probe now share the same write path. It stores
the check, derives cached state, and changes incidents in one Neon HTTP transaction.
An advisory transaction lock serializes probe writers; ordered component row locks protect
all affected services against configuration changes during recovery. External probes and email requests happen outside
these locks. The observation timestamp is captured before the external probe so a
slow earlier request does not replace newer evidence. Results for changed or inactive
configurations are discarded. Ordering is deterministic for equal timestamps.

- Outage: the existing configured sustained-outage threshold opens an investigating
  incident if no open incident already covers the service.
- Recovery: at least three consecutive successes spanning two minutes move an
  automatically created incident to monitoring.
- Resolution: at least five consecutive successes spanning four minutes resolve it.
- Every affected service must remain active, have fresh checks, and satisfy the
  required recovery window. Gaps above three minutes, maintenance, missing results,
  future timestamps and rapid manual clicks cannot satisfy recovery.
- A fresh failure during monitoring returns the incident to investigating.
- Resolved incidents and their timelines remain in history. A unique outage slug
  prevents reopening the same already-resolved outage window.

Manual and scheduled incidents are never automatically recovered. Editing an
automatic incident's metadata or posting a manual timeline update permanently
pauses its automatic recovery. The admin detail page shows that ownership. The
pause survives deletion of the operator account; manual resolution stays available.

Only the winning committed transition returns a notification event. Each timeline
update changes atomically with the incident. Automatic fanout is awaited outside
the transaction and uses a stable per-update/subscriber provider idempotency key.
Fanout retains the existing subscriber suppression/throttling and is best-effort,
not a durable outbox. A process crash can lose a notification; recipient delivery
and exactly-once delivery across providers are not established by these changes.

## Deployment

Apply `0059_status_incident_recovery` through the reviewed migration release process
before deploying code that reads `automation_paused`. This additive migration
preserves current states/history and pauses existing automatic incidents with
recorded human-authored timeline updates. Do not run the default component seed
against production to apply this change; it overwrites managed configuration.

After deployment, verify the deployed commit, scheduler cadence and per-component
latest check times. Untouched automatically created incidents with already healthy,
fresh recovery windows can resolve during the next probe cycle and notify existing
subscribers. Review currently open incidents before rollout. Operator-managed
incidents remain open until an operator resolves them. Keep raw history and annotate
past monitoring configuration failures rather than resetting uptime percentages.

Use the owned database suite for migration, rollback, overlapping writers, recovery,
operator takeover and freshness regressions. The critical browser suite checks the
real public stale-monitoring surface with synthetic fixtures. No production probe,
incident update, email or database mutation is required for these tests.
