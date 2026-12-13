# ClientFlow repository context review

**Historical snapshot:** retained for the review trail. Findings/version descriptions below are dated 2026-11-18 and may have been superseded. Use the [current architecture](SYSTEM_ARCHITECTURE.md), [operations runbook](OPERATIONS_RUNBOOK.md) and [issue register](../CLIENTFLOW_PRODUCTION_ISSUES.md) for maintained guidance and current remediation status.

Reviewed 2026-11-18. This is a source-based context review, not a certification that every path works in production. No application code or database state was changed. Secrets in local environment files were not inspected.

## Application map

ClientFlow is a Next.js 16.1.6 / React 19.2.3 modular monolith for agency work management. The major surfaces are public marketing/help/legal pages, authentication, subscription selection, onboarding, a workspace, a client portal, platform administration, a status subdomain, a versioned external API, and an Electron desktop wrapper.

The workspace covers clients, projects, task boards/list/calendar, task detail/comments/attachments/subtasks/assignees, time tracking, files, invoices, team/invitations, notifications, analytics, billing, security, and settings. Settings include branding, role/member permissions, integrations, API keys, webhooks, and SSO. Platform administration operates across organizations and includes billing/support/status/feature flags and webhook recovery.

## How the pieces connect

- `app/`: route composition, server-rendered initial reads, API handlers, and client-facing screens. Many pages delegate to sibling `index.tsx` implementations.
- `core/`: browser HTTP repositories, React Query hooks, entities and query keys; despite some documentation, this is not uniformly framework-independent business logic.
- `server/`: database-backed domain services, server actions, authorization, billing and infrastructure. Routes generally validate/authenticate and delegate here.
- `schemas/`: Zod input validation. `config/`: navigation, permission defaults, plan gating, and public content.
- `db/auth-schema.ts` plus `db/schemas/`: auth; access/organizations; work; billing; platform; integrations; support; status. Drizzle migrations live under `drizzle/`.
- `providers/`: React Query and client providers. Forms use React Hook Form; URL filters use nuqs; UI uses Tailwind/Base UI/shadcn patterns.

Better Auth handles sessions, password/social sign-in, two-factor and email OTP. New users bootstrap an organization. Active organization resolution accepts a cookie selection only from the user's active memberships in active organizations, then falls back to their oldest membership. Protected layout applies subscription, onboarding, verification, session-age, IP, and plan-route checks. API guards independently validate sessions and IP policy; layout checks do not automatically cover API handlers.

Neon PostgreSQL through Drizzle's HTTP adapter stores application data. Tenant filtering is performed in services, with extra tenant assertions on selected detail reads. RLS is explicitly disabled by default and requires a separate rollout. Redis supports rate limits and realtime infrastructure. Stripe handles subscription billing; Cloudinary stores uploads; Resend/EmailJS supply email; Inngest optionally queues email. Other systems include push/SSE, Slack/Teams, Sentry, consent-gated PostHog, status probes/rollups/incidents and authenticated external cron calls.

The desktop app loads the hosted web app and exposes a small preload bridge, with context isolation, sandboxing and Node integration disabled. Desktop authentication uses a per-launch nonce and an exchange flow.

## Concrete findings

1. **High: interactive transactions use an incompatible driver.** `server/db/client.ts` initializes `drizzle-orm/neon-http`. Installed `node_modules/drizzle-orm/neon-http/session.js:152` explicitly throws `No transactions support in neon-http driver`. Callback transactions are used in account deletion (`server/account/deletion.ts:171`), admin status component/incident actions and automatic incident creation. Those paths cannot complete their transaction through the configured client. The RLS wrapper has the same limitation.
2. **High: authorization is broader than configured permissions.** `server/clients.ts:118` and `server/projects.ts:135` omit member overrides when resolving permissions and combine create/edit into `canWrite`. Mutations, including delete, reuse that flag. Read helpers do not reject invisible modules. Session-authenticated API routes delegate directly to these services. Consequently custom permissions and the client portal boundary are not reliably enforced by these endpoints. Task list/create also warrant immediate follow-up: their service and route entry points check organization/session but do not apply module permissions.
3. **High: API idempotency permits duplicate mutations.** `server/api/v1-with-idempotency.ts:43` checks for a saved response, executes the handler, then records the result. Concurrent requests can both execute before either records. `server/api/idempotency.ts` upserts the response afterwards, which cannot undo duplicate effects. Its comment claiming at most one effect is incorrect. Request hashes also cover the body without binding the operation/path, allowing accidental replay across endpoints with identical bodies and keys.
4. **High: authentication secrets can reach logs.** `server/auth/auth.ts:101-125` logs reset/verification URLs on email failure or non-delivery; line 205 logs a fallback sign-in OTP. These branches have no production-only exclusion. Logging bearer links/codes exposes credentials to log readers and collectors when delivery fails.
5. **Medium: production CSP conflicts with configured features.** `next.config.ts:44-49` omits `challenges.cloudflare.com` from script/frame sources, while `components/security/TurnstileWidget.tsx` injects its script. With Turnstile keys configured and CSP enforced, the challenge is blocked and server verification can reject submissions. The connect policy also needs checking against actual Cloudinary upload and PostHog endpoints.
6. **Medium: API policy coverage differs from page policy.** `requireAuth()` checks session and IP; it does not reproduce the protected layout's verification, session-age, subscription-access and plan-route gates. Review each domain's server enforcement before treating layout redirects as access control.
7. **Medium: durability and concurrency need deeper integration coverage.** Many audit/webhook writes run without awaiting completion. Serverless execution can end before they persist. Stripe's event insert deduplicates rows but does not prevent concurrent dispatch of an unprocessed event. A handler-level concurrency review is needed before claiming exactly-once effects.

## Verification and limitations

The repository has Vitest unit tests (with global database/schema aliases to mocks), Playwright public/authenticated flows and accessibility tests. CI checks migrations, types, lint, unit tests, build and bundle budget. Dependency auditing is non-blocking; Playwright is not part of the main CI workflow. E2E setup may create a user and mutate data, so it was not run against the configured environment during this read-only review.

Typecheck, unit tests and lint were launched locally using `npm.cmd` because PowerShell blocks the `npm.ps1` entry point. All three remained running for several minutes without completion (Vitest printed its startup banner but no test results); they were interrupted. Their status is inconclusive, not passing or a diagnosed code failure. A passing mocked unit suite would not validate the real transaction driver, tenant isolation or live vendor integration behavior.

Existing audit/readiness documents conflict across development stages. For example, `docs/architecture.md` still describes mock-backed modules and absent billing services which now exist. Treat current source as authoritative. README readiness percentages are historical claims, not measurements established by this review.

Still unverified: browser rendering across roles/devices, a production build, live database constraints/migration state and query performance, full cross-tenant negative testing, SSO protocol/provider interoperability, payment lifecycle and webhook concurrency, real email/upload/push delivery, cron scheduling, recovery procedures and packaged desktop behavior. A comprehensive line-by-line and runtime audit remains additional work; this document captures the architecture and the strongest findings from the context review.
