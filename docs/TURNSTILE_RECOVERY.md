# Turnstile recovery (CF-071)

`TurnstileWidget` keeps the existing optional development behavior: an absent/blank `NEXT_PUBLIC_TURNSTILE_SITE_KEY` renders nothing and requests no SDK. Server verification policy is unchanged; a client load failure does not grant access or bypass a configured verifier.

## Loading and retry

`components/security/turnstile-script.ts` shares one in-flight load across mounted consumers. It resolves only when the SDK exposes usable render/remove methods. Script errors, blocked insertion, load without a usable API and a **15-second script-load deadline** reject the attempt, remove its owned script/listeners/timer and release the cached attempt. The next acquisition can request a fresh script.

A successful SDK remains reusable across widgets and navigation. Failed attempts are never cached as successful loads. The last consumer's release abandons a still-pending load; a microtask grace period permits React Strict Mode's cleanup/remount to reuse it. Unmounting one consumer does not interrupt others. Cleanup only removes this loader's pending script, not an unrelated script or another widget.

The widget displays a live loading status and an alert for failures, with a native **Retry security verification** button. Retry is a non-submit action and transitions immediately back to loading. Script failures request a fresh SDK; failures after SDK load reuse the SDK and create a new widget. No page reload or automatic retry loop is required.

## Tokens and widget lifecycle

Success updates one React-owned hidden field and the optional `onToken` callback. Provider-generated response fields are disabled, including with a custom field name, so form data has one authoritative response value.

Expiry, challenge error, interactive timeout and unsupported-browser callbacks clear both the hidden token and the parent callback value and show retry feedback. A failed/retired widget cannot publish a later token. Retry removes the previous widget before rendering another. Missing widget IDs and render exceptions also enter the failure state.

Site-key/theme changes create a fresh widget session and retire its token. Unmount removes the widget and clears parent token state. Changing an inline `onToken` callback alone does not tear down a healthy widget; subsequent events use the latest callback. The SDK instance captured for a widget owns its removal, even if the window global changes later.

Application retry/expiry handling uses `retry: never`, `refresh-expired: never` and `refresh-timeout: never`, with the application's explicit retry action controlling recovery. The script deadline applies to SDK loading, not the time allowed for a person to solve a challenge. Server token verification remains authoritative.

## Validation and references

`tests/unit/turnstile-widget.test.tsx` uses the actual component/loader with controlled DOM script events, SDK callbacks and theme values. Cases cover loading, errors/timeouts, failed insertion, missing/partial API, recovery, form data, parent token invalidation, concurrency, abandonment, stale callbacks, Strict Mode, inline callbacks and theme changes. Related sign-in navigation/transport/protection suites retain existing challenge admission behavior.

These checks do not contact Cloudflare, validate a real site key or verify browser/CSP/network behavior end to end. No database migration, dependency update or server policy change is required.

The SDK options and callbacks follow Cloudflare's [widget configuration reference](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/) and [client-side error handling](https://developers.cloudflare.com/turnstile/troubleshooting/client-side-errors/). No provider diagnostics or token values are displayed or logged by this implementation.
