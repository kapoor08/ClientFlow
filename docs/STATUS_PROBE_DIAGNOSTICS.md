# Read-only probe diagnostics

Open **View probe diagnostics** in a status-component row to visit `/admin/status/components/[id]`. The page requires the same verified platform-admin access as the rest of the console, checks authorization before reading data, and returns 404 for an unknown component.

Opening or refreshing diagnostics does not run a probe, write a result, update cached state, send provider requests or trigger incident automation. **Probe now** remains a separate mutation. The new page has no automatic polling.

The page shows:

- Active/inactive monitoring, cached state, its last update time and the state derived from current stored records/maintenance windows.
- Current approved HTTP origin, method and expected status, or a summary of the signal/Stripe probe. URL paths, queries, embedded credentials and request bodies are omitted. Malformed or unsupported configurations receive a generic summary.
- Whether the supported monitoring/Stripe key is present on the server. This does not validate the key, display any part of it or read an arbitrary environment-variable name. Empty HTTP authentication means no credential is required; invalid configuration does not establish credential validity.
- The latest recorded check and up to 50 results, newest first, with UTC timestamps, success/failure, target HTTP status, latency, a reviewed category and guidance. Timestamp/ID ordering makes the displayed history deterministic for ties. The existing component/time index supports the bounded history query.

Stored raw error text is never returned in the diagnostic DTO. Older network/provider exceptions may contain secrets or URLs. Categories use recorded HTTP status and tightly matched known messages; unrecognized failures receive generic guidance. In particular, target 401/403 results indicate authentication/authorization rejection, even if the cron/probe endpoint itself returned HTTP 200. A successful job invocation does not establish downstream health. Null latency/status and components without recorded checks are displayed explicitly.

The latest five checks drive state: three leading failures mean outage, other failures mean degraded, and all successes mean operational. Missing, stale or future-dated latest evidence cannot establish health and derives unknown outside active maintenance. Cached state can differ until the next cycle. Reads are not an atomic snapshot across concurrently changing checks/configuration/maintenance. No historical configuration snapshots exist, so current settings are not presented as proof of what a past check used. Viewing diagnostics does not initiate probes or incident changes. See [freshness and automatic recovery](STATUS_RECOVERY.md) for recovery windows, operator control and migration requirements.

Tests cover bounded/newest-first results, safe projection, credential presence without values, unsupported configuration, empty/inactive/missing components and unchanged database state/history. The isolated browser regression uses a synthetic historical 401 with a private marker, verifies the row link and guidance, confirms raw text is absent after refresh, observes no Probe now request, and verifies non-admin denial. No production probes or real credentials are used.

No migration, environment key or cron job is required. This adds a bounded detail view; the separate unbounded admin list issue remains tracked under PO-024.
