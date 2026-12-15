# Admin timestamp rendering

Admin relative timestamps use `components/admin/shared/RelativeTime.tsx`. The server and first hydration pass render the same ISO UTC timestamp inside a semantic `time` element. After hydration, a shared external clock enables relative labels and refreshes them every minute. The exact UTC instant remains available in `dateTime` and `title`.

One timer serves all mounted consumers and stops when the last consumer unmounts. The server snapshot is always null, including when another client view already initialized the clock. No hydration warning is suppressed. Without JavaScript, the absolute timestamp remains readable.

`useAdminNow` also supplies API-key expiry, billing processing-lease expiry and support SLA indicators. Expiring keys initially show Checking, with revoke unavailable until the clock is ready; processing events initially remain Processing. SLA decisions wait for hydration. These are presentation states only: authorization, expiry and replay admission remain enforced by the backend. Labels can lag by up to one refresh interval, and an incorrect browser clock can affect relative wording after hydration.

`utils/admin-time.ts` normalizes timestamp inputs for stable absolute admin output. Prefer Date values or ISO timestamps with explicit offsets. Date-only ISO values and offset-less ISO timestamps are interpreted as UTC. Locale-dependent strings are rejected with a fallback. Date rendering does not modify persisted timestamps or workspace timezone settings.

The change covers dashboard recent users, user details/sessions/audit history, API keys, webhooks/deliveries, billing events/subscriptions, support tickets/messages/activity, contact submissions, organizations/members/projects/clients and invitations. Incident dates and organization detail date fields use explicit ISO UTC output; analytics day labels specify UTC.

Verification uses focused unit tests and an isolated Chromium regression. Unit tests server-render, advance the clock across a minute/expiry/SLA boundary, hydrate with recoverable-error capture, check periodic updates, fallback inputs, Strict Mode and timer cleanup. The browser regression uses synthetic platform-admin authentication/MFA, a Pacific/Auckland timezone and a clock two minutes ahead of the UTC local server across four admin pages. No real account or provider operation is required.

Focused commands:

```sh
npx vitest run tests/unit/admin-time-hydration.test.tsx
npx playwright test --config playwright.critical.config.ts tests/critical/admin-time-hydration.spec.ts
```

Run the browser command only through the guarded critical-test fixture, with its synthetic database and identity marker. It does not target a deployed application.
