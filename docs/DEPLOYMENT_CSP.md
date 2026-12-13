# Deployment content security policy (CF-045 / CF-046)

`next.config.ts` builds baseline production security headers with `config/security-headers.ts`. Middleware supplies a fresh nonce-bearing policy for each rendered response. CSP is enforcing by default; `CSP_REPORT_ONLY=1` selects the diagnostic report-only response header. Development omits CSP and HSTS, so development browsing alone cannot verify production compatibility.

Public feature settings and headers are compiled into the deployment. Rebuild and redeploy after changing a public key/host or `CSP_REPORT_ONLY`; changing an environment value does not update an already-built deployment on the next request. Keep build/start settings aligned. A reverse proxy/CDN must not append another incompatible enforcing policy: browsers enforce all received policies.

## Allowed external features

The actual root CSS also loads `fonts.googleapis.com` styles and `fonts.gstatic.com` fonts; only those corresponding style/font sources are granted. They receive no script permission.

| Feature                            | Configuration                                                             | Policy grants                                                                                                    |
| ---------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Turnstile                          | Nonblank `NEXT_PUBLIC_TURNSTILE_SITE_KEY`                                 | `https://challenges.cloudflare.com` in `script-src` and `frame-src`                                              |
| PostHog US cloud                   | Nonblank `NEXT_PUBLIC_POSTHOG_KEY`; host omitted or a recognized US alias | `https://us.i.posthog.com` and `https://us-assets.i.posthog.com` in `connect-src`; assets origin in `script-src` |
| PostHog EU cloud                   | Nonblank key and recognized EU host                                       | Equivalent EU ingestion/assets origins; US origins remain absent                                                 |
| Custom HTTPS analytics proxy       | Nonblank key and absolute HTTPS host, optionally with path/port           | Only the normalized proxy origin in `connect-src` and `script-src`                                               |
| Same-origin analytics proxy        | Nonblank key and `/ingest`-style host path                                | Existing `'self'` covers both; proxy must forward ingestion, config and asset paths                              |
| Project/task/logo upload transport | Authenticated application content endpoints from CF-043                   | Existing `'self'` in `connect-src`; no browser Cloudinary upload permission                                      |

`config/posthog.ts` supplies the browser SDK and CSP with the same normalized endpoint configuration. Recognized cloud aliases are canonicalized to their regional ingestion endpoint and paired asset endpoint. The provider sets `asset_host` explicitly. Custom proxy paths are retained in SDK URLs while only their origin enters the header. Disabled analytics does not validate or grant access to an unused host. Blank public keys are treated as disabled by the policy and browser components.

Enabled production analytics rejects non-HTTPS absolute hosts, protocol-relative URLs, credentials, query/fragment delimiters, wildcards, header/directive injection characters and ambiguous cloud lookalikes. HTTP localhost analytics hosts are supported only outside production. Invalid enabled configuration fails the configuration load/build rather than emitting a broader policy. The application does not provision proxy routes automatically.

The existing Stripe and Vercel script grants, framing denial, object blocking and other security headers remain in place. There is no broad `connect-src https:`, wildcard PostHog trust, `unsafe-eval` or Cloudinary browser API permission. CF-046 removes `unsafe-inline` from `script-src` and explicitly sets `script-src-attr 'none'`. Inline styles remain supported independently. PostHog session recording remains disabled; toolbar, embedding/heatmaps, site apps and new external features require their own policy review before enablement.

## Per-response nonces and rendering

Production middleware obtains 18 cryptographically random bytes (144 bits) from Web Crypto and encodes a fresh base64 nonce for each request. Incoming `x-nonce`, enforcing CSP and report-only CSP request headers are discarded. The server-generated nonce enters the forwarded `x-nonce` and enforcing **request** CSP header, and the matching policy enters the selected **response** header. Next reads the request policy to annotate framework scripts and streamed hydration. Even in diagnostic report-only response mode, the internal request uses the enforcing header name so Next still finds the nonce; report-only responses intentionally do not block injected code.

The root layout reads `await headers()` and passes the trusted nonce to its JSON-LD and loader. Pricing JSON-LD also receives it. New legitimate inline scripts must receive this request nonce, including initialization scripts injected by providers such as `next-themes`. Do not put a shared nonce in an environment variable, local storage or a cookie. Configured external scripts remain governed by the exact CF-045 origins; this policy does not enable `strict-dynamic` or extend script-origin trust.

Reading request headers at the root makes the entire HTML tree dynamic, including public/status pages. Page-level static optimization, HTML ISR and partial prerendering cannot provide a nonce-bearing cached shell. Document/RSC responses are marked `private, no-store` with CDN/Vercel no-store directives. Middleware covers dotted document slugs, prefetches and status rewrites/redirects; immutable Next assets and known favicon/logo files are excluded. Ordinary static image cache policy and API cache policy remain with their normal handlers. The baseline production policy has no inline-script permission even if nonce middleware is accidentally bypassed, so missing nonces fail closed rather than restoring broad inline execution.

Expect more request-time rendering and server work; do not override HTML no-store with a CDN rule or static export. Existing `revalidate` declarations can govern eligible data-cache operations but no longer promise HTML ISR, and direct database reads are not cached merely by that declaration. Cache reusable public data separately where needed, and measure latency/load after rollout. This task does not change database-query caching. Rebuild/redeploy matching application and middleware code together; verify a new nonce across repeated document requests and matching nonce attributes in the delivered HTML.

## Production browser verification

Run:

```sh
node scripts/test-csp-production.mjs
```

The script builds an isolated Next.js fixture in production mode with Turbopack, then serves it with `next start` on port 3125. It uses the actual root configuration, middleware and root layout, including JSON-LD, NextTopLoader, client providers and cookie/analytics initialization. Fixture content imports the real `TurnstileWidget`, consent helpers and upload repository, plus a nonce-aware `next-themes` provider. It has no application database routes and does not run the account-creating global e2e setup. Existing Playwright Chromium installation is required; `PLAYWRIGHT_CHROMIUM_EXECUTABLE` can select an explicitly managed compatible Chromium binary.

Cloudflare scripts/frames, analytics responses, font stylesheet and the application's upload endpoint are deterministic Playwright network fixtures. All other external requests are aborted, so no live challenge solving, analytics collection or provider storage occurs. Chromium still enforces the real response CSP before scripts, frames or requests can run. Checks verify challenge script/frame access and token delivery; analytics consent, SDK ingestion and asset-config requests; asset script execution; same-origin raw upload transport; JSON-LD nonce matching; streamed content and client navigation/counter hydration; and zero feature-related CSP violations. Negative probes require enforcing violations for unrelated script/connect origins, unnonced/attacker-nonced inline scripts and inline event handlers. A genuine nonce-bearing inline script must execute. A repeated request with forged policy/nonce headers must yield a fresh matching nonce in its own policy and HTML.

Set `CSP_TEST_POSTHOG_HOST` to exercise another deployment host. For example, in PowerShell:

```powershell
$env:CSP_TEST_POSTHOG_HOST='https://eu.i.posthog.com'
node scripts/test-csp-production.mjs
```

Other useful cases are `https://metrics.example.test/ingest` and `/ingest`. The test runner always uses dummy public keys and intercepts these hosts. Run one build/test invocation at a time: variants share the fixture build directory and server port. Unit tests cover US/EU aliases, custom origins/paths/ports, disabled features, report-only mode, development and malformed configuration. The fixture verifies CSP compatibility at browser/provider boundaries; it does not certify live provider availability, private delivery, challenge verification, ingestion acceptance, upload authorization or the full application production build.

Multiple host arguments run sequential builds/tests in one invocation:

```sh
node scripts/test-csp-production.mjs https://eu.i.posthog.com https://metrics.example.test/ingest /ingest
```

The fixture's synthetic event button disables PostHog bot filtering for that one automated test context and sends immediately; otherwise the SDK intentionally drops Chromium automation events. The real application's bot filtering and event batching are unchanged.

## Provider references and upgrade review

- [Cloudflare Turnstile CSP](https://developers.cloudflare.com/turnstile/reference/content-security-policy/) documents the script/frame origin and same-origin pre-clearance connection.
- [PostHog CSP and ingestion domains](https://posthog.com/docs/advanced/content-security-policy) documents regional ingestion and asset hosts, including asset-domain config fetches. PostHog recommends wildcard trust for future routing flexibility; ClientFlow deliberately lists exact configured origins. Re-run these checks and review the SDK request router on dependency/provider changes.
- [Next.js nonce policy guidance](https://nextjs.org/docs/app/guides/content-security-policy) explains request/response nonces, dynamic rendering and cache restrictions. The installed guides at `node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md` and `01-app/03-api-reference/05-config/01-next-config-js/headers.md` are the implementation reference for this installed version.
