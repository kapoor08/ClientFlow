# Status HTTP probe policy

HTTP probes validate their configuration both in platform-admin create/update actions and again before each request. Existing database rows do not bypass runtime validation. A rejected save does not mutate the component or insert a completed audit event.

## Approved destinations

- The default approved origin is `NEXT_PUBLIC_APP_URL`. Set it to the canonical public HTTPS application origin, without a path, query, fragment or credentials (for example, `https://www.client-flow.in`). `{APP_URL}/...` resolves against this origin.
- Optional `STATUS_PROBE_ALLOWED_ORIGINS` accepts comma-separated additional public HTTPS origins, such as `https://monitor.example.com,https://service.example.com`. Only deployment operators configure this list; the component editor cannot extend it. Empty means no additional origins. Malformed entries fail closed.
- Public probes use the shared guarded outbound transport: HTTPS on port 443, exclusively public DNS answers, a socket lookup pinned to the validated address, hostname/certificate verification, no pooled socket reuse, a five-second timeout and bounded response headers. Response bodies are discarded.
- Private, loopback, link-local, metadata and reserved addresses are blocked, including mixed public/private DNS answers and alternative IP encodings. All redirects are rejected. Configure the final canonical origin rather than relying on a redirect.
- Syntax/origin checks run when saving; DNS validation runs immediately before connecting. Saving a component does not prove its destination is reachable.

## Monitoring credential

The persisted `authValueEnv` field remains for compatibility, but it is a fixed credential alias, **not an arbitrary environment lookup**. Supported authenticated configuration:

```json
{
  "kind": "http",
  "url": "{APP_URL}/api/v1/clients",
  "method": "GET",
  "expectedStatus": 200,
  "authHeader": "X-API-Key",
  "authValueEnv": "STATUS_MONITORING_API_KEY"
}
```

Only the server's `STATUS_MONITORING_API_KEY` value is read. It is sent exclusively to the configured app origin's exact `GET /api/v1/clients` path, without a query string. Additional approved origins cannot receive it. A missing key fails without making a request. The raw value is not stored in component configuration or returned in probe results. Generate a real dedicated ClientFlow API key as described in [API key access policy](API_KEY_ACCESS_POLICY.md); a random string alone is not an authenticated ClientFlow key. Use the raw key without a `Bearer` prefix.

For unauthenticated HTTP probes, leave both auth fields empty. Custom header names and other credential aliases are rejected. GET requests cannot carry a body; POST bodies retain the existing 2,000-character bound. Existing configurations using a different alias/header or destination must be corrected before they will pass.

Probe failures expose a generic policy/network message or the expected versus actual HTTP status. They do not expose arbitrary exception text, destination response bodies or provider errors. A cron route returning HTTP 200 still means the job executed; inspect the nested probe result to determine service health. A downstream 401 means authentication failed and remains an outage.

## Local development and isolated tests

To probe a local app, explicitly set `STATUS_PROBE_ALLOW_LOCAL=1` with `NODE_ENV=development` or `test` and use an exact loopback HTTP `NEXT_PUBLIC_APP_URL`, such as `http://localhost:3000`. The exception permits only that app origin and port, pins localhost to numeric loopback without DNS, and rejects redirects. IPv6 loopback uses `::1`; other supported local names use `127.0.0.1`.

Production ignores this opt-in. Additional origins cannot grant access to private networks. Do not copy real production credentials into local fixtures. The browser verification fixture uses a disposable database, synthetic accounts and a synthetic monitoring key.

## Rollout

No database migration is required. Review existing HTTP component URLs/auth fields and the canonical application origin before deployment. Keep `STATUS_PROBE_ALLOWED_ORIGINS` empty unless additional public services require probes. The existing app-origin seed configurations continue to use the supported credential alias; this change does not create or rotate a production API key. Redeploy after changing server environment configuration, then verify individual results and incident recovery through the existing probe workflow.
