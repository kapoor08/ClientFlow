# ClientFlow

### Multi-Tenant SaaS Application for Agencies & Service Teams

---

## Overview

ClientFlow is a multi-tenant SaaS application for managing clients, projects, tasks, billing, files and collaboration. The repository includes database-backed domain services, a client portal, platform administration and an Electron shell.

Production remediation is in progress. Implemented code, local test evidence, configured CI checks and verified deployed behavior are separate states; the [dated feature and evidence matrix](docs/PRODUCTION_EVIDENCE.md) records their boundaries. The feature inventory below describes source capabilities, not a production certification or a successful exercise of every provider flow.

**Configured public URL:** [client-flow.in](https://client-flow.in) (availability was not checked for this documentation review).

**Production status:** remediation is in progress. The [issue register](CLIENTFLOW_PRODUCTION_ISSUES.md) records implemented fixes, unresolved issues and pending native/provider checks. Start with the [maintained documentation](docs/README.md); historical aggregate scorecards are not current production evidence.

---

## Tech Stack

### Frontend

| Layer       | Technology                        |
| ----------- | --------------------------------- |
| Framework   | Next.js 16 (App Router)           |
| Language    | TypeScript 5                      |
| Styling     | Tailwind CSS v4 + shadcn/ui       |
| State       | TanStack Query v5                 |
| URL State   | nuqs v2                           |
| Forms       | React Hook Form + Zod v4          |
| Rich Text   | Tiptap v3 (mentions, attachments) |
| Drag & Drop | dnd-kit                           |
| Charts      | Recharts                          |
| Animations  | Framer Motion                     |
| Markdown    | react-markdown + remark-gfm       |
| Analytics   | PostHog (consent-gated)           |

### Backend

| Layer              | Technology                              |
| ------------------ | --------------------------------------- |
| API                | Next.js Route Handlers                  |
| Auth               | Better Auth 1.7.25 (locked runtime/CLI) |
| Database           | PostgreSQL (Neon serverless)            |
| ORM                | Drizzle ORM                             |
| Cache / Pub-Sub    | Upstash Redis (REST + ioredis TCP)      |
| Rate Limiting      | @upstash/ratelimit (sliding window)     |
| Async jobs         | Inngest (optional, soft-skip)           |
| Payments           | Stripe v20 (with circuit breaker)       |
| Email              | Resend / EmailJS (dual-provider)        |
| File Storage       | Cloudinary                              |
| Push Notifications | Web Push (VAPID)                        |
| Real-Time          | Server-Sent Events (SSE)                |
| Bot Protection     | Cloudflare Turnstile (soft-skip)        |
| Error Logging      | Structured application/platform logs    |

---

## Architecture

ClientFlow uses a **modular monolith** with shared PostgreSQL persistence. Tenant-owned domain records use organization predicates and reviewed composite relationships; authentication, global catalog and platform administration data have different scopes. See the [current architecture](docs/SYSTEM_ARCHITECTURE.md) and [tenant policy](docs/TENANT_ISOLATION.md) for enforcement boundaries. Application-mode isolation remains the source default; RLS activation awaits its separate role/staging rollout.

```
app/
├── (public)/          # Marketing, pricing, legal, /help (KB)
├── (protected)/       # Authenticated workspace + client portal
├── (onboarding)/      # New-user onboarding flow
├── auth/              # Auth pages (sign-in, sign-up, email-OTP, MFA, SSO)
├── admin/             # Platform admin (users, orgs, plans, flags, both webhook DLQs)
├── api/
│   ├── v1/            # Public REST API (X-API-Key, GET + POST + Idempotency-Key)
│   ├── cron/          # Authenticated jobs (canonical config/cron-jobs.json catalog)
│   ├── webhooks/      # Inbound (Stripe, Resend bounce/complaint)
│   ├── inngest/       # Inngest function dispatch endpoint
│   ├── openapi.json/  # Hand-written OpenAPI 3.1 spec for /api/v1
│   └── ...            # Internal session-authed endpoints
│
core/                  # Browser repositories, HTTP transport and React Query hooks
lib/                   # Shared utilities, service functions
│   ├── analytics/     # PostHog client + server event capture
│   ├── billing/       # India GST module (HSN/SAC, GSTIN, CGST/SGST/IGST snapshot)
│   └── feature-flags.ts  # In-house DB-backed flag evaluation (per-org overrides)
server/
│   ├── api/           # ApiError + helpers, v1 mutations, idempotency
│   ├── auth/          # BetterAuth + permissions + tenant guard
│   ├── billing/       # Stripe event handlers, dunning, GST snapshot
│   ├── cron/          # runCron wrapper (structured logs + duration)
│   ├── db/            # Drizzle clients + transaction-bound tenant transport
│   ├── email/         # Send pipeline (suppression + category opt-out + queue)
│   ├── observability/ # Structured logger
│   ├── queue/         # Inngest client + functions
│   ├── security/      # Audit log, IP allowlist, Turnstile
│   └── third-party/   # Stripe (with circuit breaker), Resend, Cloudinary
db/
├── schemas/           # Drizzle schema files per domain
│   ├── access.ts      # Orgs, roles, memberships, API keys, outbound webhooks + DLQ
│   ├── work.ts        # Clients, projects, tasks, time entries
│   ├── billing.ts     # Plans, subscriptions, invoices (incl. GST snapshot fields)
│   ├── platform.ts    # Notifications, prefs (per-event + per-category), feature flags
│   └── support.ts     # Support tickets
emails/templates/      # 46 HTML email templates
config/
│   ├── kb-articles.ts # Knowledge-base article content (markdown)
│   ├── navigation.ts  # User sidebar nav
│   └── ...
scripts/
│   ├── bundle-budget.mjs  # Per-route JS-size gate (CI step)
│   └── rls/           # Postgres row-level security rollout (disabled-by-default)
docs/                  # Explicitly selected guides/evidence; superseded drafts stay private
drizzle/               # Reviewed migration SQL and journal
```

---

## Features

### Authentication & Security

- **Email / Password** authentication via BetterAuth
- **Google OAuth** (configurable)
- **Two-Factor Authentication (TOTP)** with backup code regeneration
- **Email-OTP fallback sign-in** - 6-digit code emailed for users without password access (`/auth/sign-in-otp`)
- **Single Sign-On (SSO)** - OpenID Connect (OIDC) authorization-code flow with signed ID tokens; SAML is not supported. Select a workspace slug to sign in. Register `/api/auth/sso/callback` as the redirect path on the configured application URL; link existing accounts through `/auth/sso/enroll`.
- **SSO enforcement** per organization (blocks non-SSO logins when enabled)
- **Password complexity policy** enforced server-side via BetterAuth `hooks.before` (8 chars + upper + lower + digit + symbol)
- **Adaptive sign-in protection** - five completed invalid-credential failures in a fixed 15-minute window trigger a bot challenge or verified email recovery; successful password admission/verified recovery clears shared Redis state. Successful sign-ins do not consume the failure allowance. See [sign-in protection](docs/SIGN_IN_PROTECTION.md)
- **Cloudflare Turnstile** on sign-up, contact, and forgot-password forms (soft-skipped when keys absent)
- **Session management** - configurable timeout per org, per-session revocation, "Sign Out All Other Devices" button
- **IP allowlist** enforcement at protected layout (CIDR + IPv6-mapped IPv4 normalisation)
- **Risky sign-in detection** with email alerts
- **Rate limiting** - 10 req/10s on auth endpoints, 120 req/60s on general API routes and a separate 10,000 req/min IP ceiling for `/api/v1` (Upstash sliding windows); 1,000 req/min per authenticated API key for `/api/v1` traffic; monthly per-key usage counter visible in the API key UI
- **Redis resilience** - Node/Edge startup configuration validation; bounded Redis decisions with a three-second deadline, production circuit/recovery probes, development-only local fallback, and sanitized outage/recovery signals. See [Redis resilience](docs/REDIS_RESILIENCE.md).

---

### Security Hardening

- **Content-Security-Policy** in _enforcing_ mode in production. `CSP_REPORT_ONLY=1` env flag flips to Report-Only as an emergency rollback path without a code change.
- **Strict-Transport-Security** (`max-age=63072000; includeSubDomains; preload`) - production only
- **X-Frame-Options: DENY**, **X-Content-Type-Options: nosniff**, **Referrer-Policy: strict-origin-when-cross-origin**
- **Permissions-Policy** locking down camera / mic / geolocation / payment except for Stripe
- **Cookie hardening** - `Secure`, `HttpOnly`, `SameSite=Lax` (production)
- **Blocking dependency policy** runs on PR/push and daily, including reviewed exceptions and immutable action pins. The last recorded audit remains blocked by a high-severity finding; see [dependency security](DEPENDENCY_SECURITY.md).
- **Staged Postgres Row-Level Security** - migration 0058 defines inert policies for 49 reviewed protected tables. Role/grant review, staging and activation remain required; follow `scripts/rls/README.md`.

---

### Privacy & Data Retention

- **Self-service personal-data export** - `/api/settings/my-data-export` returns a versioned JSON attachment with 17 allowlisted account, preference, activity, work and public support categories; includes an explicit exclusion manifest and omits credentials, push endpoints and unstructured metadata. See [export inventory](docs/PERSONAL_DATA_EXPORT.md). Audit logging is best effort.
- **Self-service account deletion (Article 17)** - 30-day grace period with cancel-anytime banner; sole-owner-with-members blocker; nightly anonymisation transaction NULLs FKs and hard-deletes session/account/notifications/push
- **Cookie consent banner** - essential / analytics / marketing tiers, `cf_consent` cookie, server-side honored
- **Signed unsubscribe footer** on every outbound email (HMAC-SHA256, timing-safe verify)
- **Email suppression list** with critical-module bypass (auth / billing / security always send)
- **Per-category email preferences** - product / billing / marketing opt-in toggles surfaced at `/notifications/preferences`; mutations audit-logged

---

### Multi-Tenant Organization System

- Users can belong to multiple organizations with independent roles
- **Organization switcher** in the app header
- Per-organization **settings**: logo, brand color, timezone, currency, session timeout, SSO config, IP allowlist, GSTIN
- **White-label branding** - brand color propagates across the full UI (buttons, badges, sidebar, backgrounds, gradients) via server-injected CSS variable overrides
- **Custom role permissions** - per-role feature access configurable by org admins
- **Member permission overrides** - individual permission exceptions per member
- **Defence-in-depth tenant isolation** - `assertSameTenant` post-fetch checks on `getClientDetailForUser`, `getProjectDetailForUser`, `getInvoiceForUser`, `getTaskDetailForUser`; Postgres RLS available as a staged opt-in (`scripts/rls/`)

---

### Role-Based Access Control (RBAC)

Five predefined roles with granular permission flags:

| Role    | Description                        |
| ------- | ---------------------------------- |
| Owner   | Full access, billing, org deletion |
| Admin   | Team management, settings          |
| Manager | Project & task management          |
| Member  | Standard workspace access          |
| Client  | Read-only client portal access     |

Permissions enforced at API layer, service layer (via `resolveModulePermissionsForUser`), and UI visibility level.

Workspace mutations bind to the organization that rendered the document, revalidate membership and reject stale-tab submissions after a workspace switch. Trusted server operations can supply an explicit actor/tenant context without cookies. See [workspace context](docs/WORKSPACE_CONTEXT.md) for the header/action contract, background authorization requirements and rollout.

Authenticated query clients are isolated by user, session and workspace. Switching organizations or signing out hides the old tree and cancels/discards its caches before cookie changes; delayed responses remain isolated from the next context. See [query cache isolation](docs/QUERY_CACHE_ISOLATION.md) for the namespace, failure behavior and race tests.

The root delegates to one URL-state adapter in `ClientProviders`. Root and authenticated query clients share one configuration while keeping separate caches. See [provider composition](docs/PROVIDER_COMPOSITION.md) for ownership, defaults and root-composition tests.

Task detail separates shared editing state, properties, comments/history, attachments and previews into focused modules. Rich-text display uses a restricted React renderer with a vocabulary shared by server sanitization. See [task-detail composition](docs/TASK_DETAIL_COMPOSITION.md) for state ownership, preview lifecycle and regression coverage.

Local tables bind configurable filters by URL key using one dynamic Nuqs mapping. Removed filters retire their own parameters while preserving unrelated page state. See [local table filters](docs/LOCAL_TABLE_FILTERS.md) for ownership and regression coverage.

Browser query cancellation reaches repository HTTP requests. Upload workflows support caller/component/identity cancellation and a two-minute upper bound. See [request cancellation](docs/REQUEST_CANCELLATION.md) for signals, controls, deadlines and committed-write semantics.

Turnstile exposes accessible load failures and explicit retry, bounds SDK loading, and clears parent/hidden token state on expiry or failure. See [Turnstile recovery](docs/TURNSTILE_RECOVERY.md) for shared loading and widget lifecycle behavior.

Account anonymization atomically removes personal credentials, factor secrets and attributable verification artifacts before retaining the disabled identity tombstone. See [account erasure](docs/ACCOUNT_ERASURE.md) for retention boundaries, rollback tests and the read-only audit.

It also suspends every membership, clears permission overrides and suspends affected workspaces without an eligible owner. Shared business records and organization-owned files/billing remain under the documented retention and external reconciliation policy; deletion does not cancel subscriptions.

Sign-out also closes notification/support EventSources and cancels reconnect timers before the auth request. Late callbacks from retired connections cannot refill the next account's UI. See [sign-out lifecycle](docs/SIGN_OUT_LIFECYCLE.md) for cleanup guarantees, caller inventory and client-navigation regression tests.

Recent search selections stay only in the current account/session/workspace's memory (six items, no subtitles). The old shared browser-storage history is removed without importing it; recents reset on reload or identity changes. See [search history privacy](docs/SEARCH_HISTORY_PRIVACY.md).

Client, project and task creation share domain commands across workspace services/actions and the public API. Commands enforce canonical input, actor capabilities, tenant references, quotas and atomic outbox writes. See [domain commands](docs/DOMAIN_COMMANDS.md) for adapter responsibilities, compatibility changes and contract tests.

Core tenant queries use shared tenant predicates, including predicates on mutation statements. Migration 0051 adds nine validated composite relationships after a fail-closed legacy audit. See [tenant isolation](docs/TENANT_ISOLATION.md) for coverage, migration preparation, global admin/job boundaries and RLS rollout prerequisites. RLS remains disabled.

History reads for comments/activity, task/project time, portal tickets and support messages use bounded cursor windows (50 default, 100 maximum), exact timestamp/ID positions and fresh access checks. Full totals remain separate from the visible page. Migration 0053 adds eight indexes and was applied to the configured database on 2026-12-02; postflight verified the definitions, valid/ready state and zero pending migrations. See [history pagination](docs/HISTORY_PAGINATION.md) for API compatibility, UI navigation, stream bounds and concurrency limits.

Work-list performance has an opt-in PostgreSQL benchmark with large/small tenants, query-count and latency budgets, and recorded plans. Task enrichment runs after page selection; migration 0052 adds eleven measured indexes (applied to the configured database on 2026-12-02). See [work query performance](docs/WORK_QUERY_PERFORMANCE.md) for evidence, repeatable commands and rollout status.

---

### Project & Client Management

- Full **CRUD for clients** with detail pages and project associations
- Full **CRUD for projects** with budget tracking, status, and member access
- **Project templates** - create reusable project blueprints with pre-defined tasks
- **Project-level membership** - control who sees each project
- **Time entries** per project and task with full UI (filters, paginated list, log-time dialog)
- **File uploads** (Cloudinary) attached to projects and tasks

---

### Task Management (Kanban)

- **Atomic card reordering** compares the drag-start order and commits one checked permutation, including filtered views. See [ordering contract](docs/TASK_REORDERING.md) for conflicts, rollout and scope.

- **Kanban board** with drag-and-drop columns and cards (dnd-kit)
- Custom board columns with color coding and ordering
- Per-task: title, description, status, priority, due date, assignees, estimates
- **Subtasks** with individual completion tracking
- **Subtask quota parity** counts each child against the same monthly task allowance and commits its audit with creation. See [quota policy](docs/SUBTASK_QUOTA_POLICY.md).
- **Task comments** with rich text (Tiptap) and @mention notifications
- **Bounded task mutations**: 1 MiB streamed JSON budgets, 64 KiB UTF-8 comments, at most 50 distinct mentions and 20 tags; bounded assignment/reorder batches. See [mutation limits](docs/MUTATION_LIMITS.md) for exact policies and 413/422 responses.
- **File attachments** per task with signed URL delivery
- **Task activity log** - full change history with old/new values
- **Atomic assignee replacement** validates active workspace members and serializes complete replacements with their audit entries. See [replacement policy](docs/TASK_ASSIGNEE_REPLACEMENT.md) for concurrency and rollout.
- **Unified task ownership** enforces a primary member within the complete assignment set, saves task/assignment edits together, and uses all members for filtering and notifications. See [ownership model](docs/TASK_ASSIGNMENT_MODEL.md).
- **Comment limit enforcement** per plan

---

### Billing & Subscriptions (Stripe)

- **Multi-plan support** (Starter, Professional) with feature flags and usage limits
- Stripe **Checkout** and **Customer Portal** integration
- **In-UI proration preview** before plan upgrade or downgrade - line-item breakdown via `/api/billing/preview-plan-change`
- **Mid-cycle plan changes** in either direction - upgrade flow charges the prorated difference now; downgrade flow applies prorated credit to the next invoice. Direction-aware copy in `PlanChangePreviewDialog` ("Upgrade plan" / "Downgrade plan" / "Change plan").
- **Trial period** management
- **Cancel-at-period-end** support
- **Usage counters** - members, projects, clients, tasks, comments, files tracked monthly
- **Plan limit enforcement** - 402 errors with upgrade prompts at quota boundaries
- **Invoice management** - Stripe automated invoices + manual invoices with line items
- **Stripe webhook processing** with fenced event claims, atomic billing commits and durable notification intents
- **Provider invoice identity** enforced by a unique index and ownership-checked atomic upserts; repeated events preserve one local invoice through payment and refund transitions. See [invoice identity](docs/PROVIDER_INVOICE_IDENTITY.md).
- **Billing ordering and recovery** uses resource leases, stale-event watermarks, current Stripe subscription snapshots and deferred prerequisite retries. See [billing event ordering](docs/BILLING_EVENT_ORDERING.md) for guarantees and limits.
- **Monthly metering** uses unique UTC month buckets and atomic PostgreSQL increments. See [monthly usage](docs/MONTHLY_USAGE.md) for time boundaries, migration safeguards and quota limits.
- **Database business invariants** add targeted status, amount, duration and tenant-reference constraints with a read-only legacy audit. Migration 0054 was applied and verified on 2026-12-07; see [constraints and rollout](docs/DATABASE_BUSINESS_INVARIANTS.md).
- **Durable domain delivery** commits client/project/task and file-upload audit and per-destination jobs with mutations, then retries asynchronously. See [domain outbox](docs/DOMAIN_OUTBOX.md) for scheduler setup, recovery, delivery guarantees and monitoring.
- **Project asset ownership** binds upload finalization and deletion to a tenant/project/user intent, exact provider key and verified resource type. See [asset verification](docs/PROJECT_ASSET_OWNERSHIP.md) for legacy review and deployment requirements.
- **Bounded uploads** validate actual bytes before provider storage, with 4 MiB project/task and 2 MiB logo limits, short-lived project reservations and scoped authenticated endpoints. See [upload protocol](docs/BOUNDED_UPLOADS.md) for deployment and legacy-signature retirement.
- **Durable project storage cleanup** commits file removal and its deletion receipt together, then retries provider deletion with expiring worker leases. See [storage lifecycle](docs/STORAGE_LIFECYCLE.md) for recovery and rollout.
- **Deployment CSP** uses fresh response nonces for inline initialization, blocks inline event handlers, and grants configured Turnstile/analytics origins while uploads stay same-origin. HTML renders per request with no shared caching. See [policy, rendering tradeoffs and production browser checks](docs/DEPLOYMENT_CSP.md).
- **API error boundaries** distinguish malformed JSON, validation, permissions, missing resources and unexpected failures. See [error contract](docs/API_ERROR_CONTRACT.md) for status codes and compatibility.
- **Atomic quota admission** couples database writes and usage, including project upload reservations with durable cleanup. See [quota admission](docs/QUOTA_ADMISSION.md) for the signing protocol and rollout requirements.
- **Manual invoice numbering** allocates tenant numbers atomically, keeps deleted draft numbers reserved, and retains issued invoices through voiding. See [numbering policy](docs/MANUAL_INVOICE_NUMBERING.md) for custom labels, migration and retention rules.
- **Manual invoice validation** shares strict schemas across the form and services, with exact per-line cent rounding, bounded totals and explicit currencies. See [invoice validation](docs/INVOICE_INPUT_VALIDATION.md) for limits and compatibility rules.
- **Manual invoice lifecycle** locks issued content and applies send/pay/void transitions with atomic payment metadata. See [lifecycle policy](docs/INVOICE_LIFECYCLE.md) for corrections, repeat actions and deployment order.
- **Invoice tax snapshots** retain explicit GST treatment, seller/state details and exact components, with consistent detail/PDF rendering. See [tax policy](docs/MANUAL_INVOICE_TAX.md) for supported modes, rounding and rollout.
- **Refund tracking** - `charge.refunded` updates `invoices.{status, refundedAt, amountRefundedCents, refundReason}` and dispatches outbound `invoice.refunded` event
- **Dunning cadence** - day 1 / 3 / 7 / 14 reminder sequence, idempotent stage walk, integrated with `daily-expirations` cron
- **Stripe circuit breaker** - in-process state machine (closed → open → half_open) with 5-failure threshold + 30 s cooldown; trips on 5xx / network / timeout; 4xx don't count. Stripe SDK timeout pinned to 10 s.
- **Billing email notifications** - payment failures, expiring cards, plan changes, overdue reminders

---

### India GST Capture

When `PLATFORM_GST_STATE_CODE` is set AND a customer org has a GSTIN AND the invoice currency is INR, every Stripe-paid invoice gets a GST snapshot at `invoice.paid` time:

- `subtotalCents` (tax-exclusive base, gross-to-net decomposed from the Stripe invoice amount)
- `taxBreakdown` JSONB - `{regime: "intra_state" | "inter_state", cgstCents, sgstCents, igstCents, totalTaxCents}`
- `gstinAtInvoice` - buyer's GSTIN at the time of payment
- `hsnSacCode` - 998314 (SaaS default)

Implementation at `lib/billing/india-gst.ts`. Customer GSTIN management at `/settings/gst`. The custom invoice PDF (`components/invoices/InvoicePDFDocument.tsx`) renders the GST breakdown for the buyer.

This module is intentionally independent of Stripe Tax - it works on any Stripe account regardless of the account's country, so a US-based Stripe account can still issue GST-formatted invoices to Indian B2B buyers.

---

### Notifications (Multi-Channel)

| Channel   | Implementation                               |
| --------- | -------------------------------------------- |
| In-App    | `notifications` table, unread badge, popover |
| Email     | 46 HTML templates via Resend or EmailJS      |
| Web Push  | VAPID-signed push subscriptions              |
| Real-Time | SSE stream via Upstash Redis pub/sub         |

- **Per-event preferences** - users control in-app and email per notification type
- **Per-category email preferences** - coarser product / billing / marketing opt-out (see Privacy & GDPR section)
- **Bulk preference updates**
- **30s polling fallback** when SSE is unavailable
- **Exponential backoff** reconnection for SSE in production

---

### Outbound Webhooks

- Organization-scoped webhook endpoints
- **12 event types**: `project.created/updated/deleted`, `task.created/updated/completed`, `client.created/updated`, `invoice.paid/refunded`, `team.member_added/removed`
- **Strict mutation validation**: shared create/update schemas bound names and URLs, require supported unique events and reject protected/unknown fields. Invalid payloads return 422; public HTTPS/DNS checks remain mandatory. See [webhook validation](docs/WEBHOOK_VALIDATION.md).
- **HMAC-SHA256** signed payloads (`X-ClientFlow-Signature` header)
- **3 retry attempts** with exponential backoff (1s, 2s, 4s delays)
- **Outbound DLQ** - every dispatch logged to `outbound_webhook_deliveries` with status (`delivered` / `permanent_fail` / `exhausted`), attempt count, response status, and error
- **Admin replay UI** at `/admin/webhook-deliveries` for `exhausted` rows; 4xx classified as permanent (no replay)
- **Test delivery** button in the UI - sends live signed ping to endpoint
- Concurrent delivery via `Promise.allSettled`

### Inbound Webhooks

- **Stripe** - signature-verified receipts with leased execution claims; billing writes, effect intents and completion commit atomically. **Admin review/retry UI** at `/admin/billing-webhook-events` shares the receiver's processor. Recovery drains pending work; uncertain dispatches require reconciliation. See [billing event execution](docs/BILLING_EVENT_EXECUTION.md) for delivery limits and scheduler setup.
- **Resend bounce / complaint webhook** at `/api/webhooks/resend` with manual Svix-style HMAC verification (5-min replay window, timing-safe compare). Hard bounces and complaints flow into `email_suppressions` and are honored on every subsequent send (critical modules bypass).

---

### Public REST API (`/api/v1`)

- **Strict `X-API-Key` authentication** via `requireV1Auth()` - no session-cookie fallback so third-party SDKs can't accidentally inherit a browser session
- **OpenAPI 3.1 spec** served at `/api/openapi.json` - importable into Postman / Insomnia / OpenAPI Generator
- **Idempotency-Key header** support on POST endpoints: operation-bound canonical JSON fingerprints, atomic entity/response commits, a 24-hour replay window and `Idempotency-Replayed: true` on replay. In-flight keys return a retryable 409; cross-operation or changed-payload reuse conflicts.
- **Per-API-key rate limit** - 1,000 req/min sliding window via Upstash, within a separate 10,000 req/min shared IP safety ceiling on v1; live quota/retry headers and monthly usage in the API key UI. See [API rate limits](docs/API_RATE_LIMITS.md)
- Endpoints today:
  - `GET /api/v1/clients?limit=&offset=`
  - `POST /api/v1/clients` (with `Idempotency-Key`)
  - `GET /api/v1/projects?limit=&offset=`
  - `POST /api/v1/projects` (with `Idempotency-Key`)
  - `GET /api/v1/tasks?projectId=&status=&limit=&offset=`
  - `POST /api/v1/tasks` (with `Idempotency-Key`)
  - `GET /api/v1/invoices?status=&limit=&offset=`
- Pagination validates integer limits 1–200 and offsets 0–10,000; malformed, repeated or out-of-range values return 422. See [pagination policy](docs/PAGINATION_POLICY.md) for session lists, SSR behavior and service limits.
- Standard error shape `{error: string}` with appropriate HTTP status

### API Keys & Developer Access

- Organization-scoped API key generation
- SHA-256 hashed storage (key shown once at creation)
- Key prefix display for identification
- Expiration options (30 days / 90 days / 1 year / no expiry)
- Per-key revocation and deletion
- Last-used timestamp tracking
- **Monthly usage counter** per key (Redis-backed, surfaces as "Calls (this month)" column)
- **In-app API reference docs** at `/developer`

---

### Observability & Reliability

- **App-hosted status page** reads persisted components, probes, incidents and uptime history. Seeded components use configured HTTP/payment probes and delivery signals; scheduler progress and signal freshness affect the result. A stored healthy result is not independent proof of current customer reachability.
- **Database readiness probe** at `/api/health` returns 200 / 503 with a three-second response deadline; root-page reachability is checked separately. This does not exercise every schema, provider or business workflow.
- **Structured logging** uses reviewed event names, bounded counters and fixed enum fields; raw exceptions, SQL/parameters, identities and arbitrary payloads are omitted. See [logging privacy](docs/LOGGING_PRIVACY.md).
- **Browser test state** is ignored at its actual Playwright path; CI audits tracked history and local structured artifacts without printing credentials. See [browser-state protection](docs/BROWSER_AUTH_STATE.md).
- **Database releases** keep build hooks migration-free; an approved expand-only job checks journal hashes, backup/compatibility review and a READY-candidate reference before `npm run db:migrate`. CI executes fresh, populated-upgrade and failure/retry migrations on disposable PostgreSQL using the installed Neon driver. See [database release and recovery](docs/DATABASE_RELEASES.md) for activation requirements, evidence scope and rollback limits.
- **Desktop navigation** compares exact parsed origins, denies child windows and reuses the secured main window for trusted popup links. See [desktop navigation policy](docs/DESKTOP_NAVIGATION.md) for URL rules, tests and release smoke checks.
- **Desktop browser handoff** uses one HTTP(S)-only broker, validated main-frame IPC senders and native confirmation with Cancel as the default. See [external-open policy](docs/DESKTOP_EXTERNAL_OPEN.md).
- **Desktop installer identities** distinguish platform/architecture, with explicit Intel/Apple Silicon download choices and macOS CI verification. Native DMG verification is pending; see [artifact release contract](docs/DESKTOP_ARTIFACTS.md).
- **Desktop release signing** separates unsigned developer output from credential-gated signed/notarized candidates, native verification and checksums. Credentialed/native lifecycle verification remains pending; see [signed release gate](docs/DESKTOP_SIGNING.md).
- **Request correlation IDs** - middleware accepts UUIDs or generates a fresh UUID, forwards it to handlers and echoes it on the response. Request-scoped logger calls include the UUID; browser/background diagnostics may have no request context.
- **Email-send retry** - 3 attempts with jittered exponential backoff (250 ms / 1 s / 4 s)
- **Async email queue** (Inngest) - when `INNGEST_EVENT_KEY` is set, emails enqueue rather than send synchronously, decoupling Resend latency from the request path. Falls back to sync send when unset, so existing flows are unaffected.

---

### Cron Jobs

The canonical [cron catalog](config/cron-jobs.json) defines 14 authenticated routes
and the reviewed Inngest alternatives. `vercel.json` contains function limits;
it does not currently declare Vercel cron schedules. The catalog records intended
cadences, not proof that an external scheduler invokes them.

Use the [operations runbook](docs/OPERATIONS_RUNBOOK.md) for authentication,
ownership, heartbeat/alert evidence, scheduling alternatives and recovery drills.
`npm run ops:check` validates source inventory; hosted schedule activation,
delivered alerts and real restore evidence remain pending under CF-093.

---

### Audit & Activity Logs

- **Audit logs** - actor, action, entity type/ID, IP, user agent, metadata - admin-only, 365-day retention enforced via nightly housekeeping
- **Task audit logs** - field-level change history (oldValues / newValues)
- **Activity logs** - broader activity feed accessible to team members
- **Admin search/filter UI** at `/admin/audit-logs` - filter by actor (name or email, debounced), entity type, date range, search by action / entity type / entity ID
- **CSV export** for both audit and activity logs
- Audit-logged actions include: `user.data_export_requested`, `user.deletion_scheduled/cancelled`, `user.email_preferences_updated`, `replay_webhook_delivery`, `replay_billing_webhook_event`, `org.gst_settings_updated`, `feature_flag.toggled`

---

### Analytics & Feature Flags

- **PostHog** integrated as a **consent-gated** provider (`components/analytics/PostHogProvider.tsx`) - reads `cf_consent` cookie on mount, listens to `cf:consent-updated` events to switch state when the user toggles consent later
- Manual `$pageview` on every App Router navigation
- Session recording disabled by default
- **5 activation funnel events** firing end-to-end:
  - `sign_up_started` (client - email & Google)
  - `sign_up_done` (client)
  - `first_project_created` (server - on `projectCount === 1`)
  - `first_invoice_paid` (server - on `paidCount === 1` from Stripe webhook)
  - `plan_upgraded` (server - on `customer.subscription.updated` price change)
- **In-house feature flag system** (`lib/feature-flags.ts` + `feature_flags` + `feature_flag_overrides` tables):
  - Two-tier evaluation: per-org override wins over global default
  - Bulk variant for fetching all flags for an org in one round-trip
  - 60 s in-process cache
  - **Admin UI at `/admin/feature-flags`** - global toggles + per-org override management; toggles audit-logged

---

### Analytics Dashboard

- Total clients, active projects, completed projects, files, revenue
- Projects by status breakdown
- Monthly project creation trend
- Monthly revenue trend (currency-aware)
- Recent project activity feed
- Client-scoped filtering

---

### Knowledge Base & Help Center

- **Real article content** (not stub copy) at `/help` - 11 articles covering workspace setup, team invitations, first client, Kanban best practices, invoice anatomy + India GST, plan changes/cancellation, 2FA, API key management, GDPR export/deletion, webhook configuration, and email troubleshooting
- Article content lives in `config/kb-articles.ts` (typed Markdown, ships with the deployment)
- Per-article static pages at `/help/[slug]` rendered with `react-markdown` + `remark-gfm`, full SEO metadata, `generateStaticParams` for pre-rendering
- Browse-by-category index with **client-side search** across titles + excerpts

---

### Client Portal

A separate, role-gated interface for external clients:

- `/client-portal` - Summary dashboard
- `/client-portal/projects` - Read-only project list and details
- `/client-portal/tasks` - Read-only task list
- `/client-portal/files` - Access to shared project files
- `/client-portal/invoices` - View and download invoices

Portal inherits org branding (logo, brand color).

---

### Email System

Dual-provider routing: **EmailJS** when `EMAILJS_PUBLIC_KEY` is set, otherwise **Resend**.

When `INNGEST_EVENT_KEY` is set, `sendEmail()` enqueues to Inngest and returns immediately - the actual provider call happens in a queued worker (`server/queue/functions/send-email.ts`). Without Inngest configured, the call is synchronous (existing behaviour preserved).

46 HTML templates across categories:

| Category       | Templates                                                                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Auth           | Verify email, password reset, **sign-in OTP**, invite, invite expired/revoked, suspicious login, membership suspended                  |
| Organization   | Role changed, account status changed, ownership transfer                                                                               |
| Tasks          | Assigned, status changed, comment added, mentioned, due soon, overdue, attachment added                                                |
| Billing        | Subscription changed, invoice available/overdue, payment failed/method expiring/changed, usage warning, quota reached, upgrade request |
| Security       | Session activity notice, forced logout notice                                                                                          |
| Operations     | Export ready, webhook failures, API key exposure, rate limit abuse, event/billing delays                                               |
| Files & Portal | Shared file uploaded, client portal enabled                                                                                            |
| Public         | Contact form acknowledgement, internal submission                                                                                      |

Every outbound email carries a signed unsubscribe footer (HMAC-SHA256). Suppression and per-category opt-out checks happen before send; critical modules (auth / billing / security) bypass both.

---

### Global Search & Command Palette

- **⌘K command palette** (cmdk-based) with grouped sections:
  - **Create** shortcuts - New Client, New Project, Invite Teammate, New Invoice
  - **Search results** - clients, projects, tasks (real data via `/api/search`)
  - **Recent history** (localStorage)
  - **Quick navigation** - all sidebar destinations
- **Keyboard-shortcut help modal** - press `?` anywhere to see all shortcuts
- **G-chord navigation** - `g d` (Dashboard), `g c` (Clients), `g p` (Projects), `g t` (Tasks), `g i` (Invoices); skips when target is editable

---

### Testing

- **Vitest** unit tests with `@testing-library/react` + `vitest-axe` matchers
- **Playwright** public/authenticated suites and isolated sign-in/tenant/role fixtures. Configured workflows and local unit evidence do not establish that every browser/provider flow passed; see the evidence matrix.
- **Accessibility tests** - `jest-axe` smoke suite on UI primitives + Playwright a11y specs (`a11y-public.spec.ts`, `a11y-protected.spec.ts`) using `@axe-core/playwright`
- **Blocking public-page quality** uses mobile/desktop profiles, three measurements, shared budgets in `scripts/quality/policy.cjs` and `.lighthouserc.cjs`, and scoped repository artifacts. PR/push and nightly workflows are configured; actual production measurements and manual accessibility evidence remain pending (CF-092).

---

### CI/CD & DevEx

- **GitHub Actions** - typecheck + lint + Vitest + build + bundle-size budget + `npm audit` on every PR and push to main
- **Bundle-size budget gate** - `scripts/bundle-budget.mjs` reads `.next/app-build-manifest.json`, sums each route's JS chunks, fails the build at 450 KB / route by default (per-route override map at the top of the script)
- **Lighthouse CI** for performance regressions (see Testing)
- **Dependabot** - weekly Monday cadence for npm + GitHub Actions, separate prod / dev groups, ignores Next/React major bumps (need coordinated upgrades)
- **Husky + lint-staged + Prettier** with Tailwind plugin
- **Conventional Commits** enforced via `commitlint` and the `.husky/commit-msg` hook
- `CHANGELOG.md` (Keep-a-Changelog format) and `.github/pull_request_template.md`
- See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for local setup, branching, commit conventions, and PR process

---

## Database Schema

PostgreSQL via Neon. Managed with Drizzle ORM.

**Tenant safety:** child records use composite tenant-scoped foreign keys (e.g. `(organization_id, project_id)`) to block cross-tenant references at the database level. Application-layer `assertSameTenant` checks add a defence-in-depth layer in detail fetchers. Migration `0058_tenant_rls_policies` supplies the reviewed inert policy set. The old `01-create-policies.sql` and `02-enable-tables.sql` templates are retired and fail closed; follow `scripts/rls/README.md` for role review, staging and coordinated activation/rollback.

**Schema domains:**

| Domain   | Key Tables                                                                                                                                                                                                                              |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Access   | `organizations`, `organization_settings`, `organization_memberships`, `organization_invitations`, `roles`, `permissions`, `role_permissions`, `api_keys`, `outbound_webhooks`, `outbound_webhook_deliveries`                            |
| Work     | `clients`, `projects`, `project_files`, `project_members`, `project_templates`, `task_board_columns`, `tasks`, `task_comments`, `task_attachments`, `task_audit_logs`, `task_assignees`, `time_entries`                                 |
| Billing  | `plans`, `plan_feature_limits`, `subscriptions`, `organization_current_subscriptions`, `invoices` (incl. India GST snapshot fields), `usage_counters`, `billing_webhook_events`, `api_idempotency_keys`                                 |
| Platform | `notifications`, `notification_preferences`, `email_suppressions`, `email_category_preferences`, `push_subscriptions`, `feature_flags`, `feature_flag_overrides`, `analytics_daily_org_metrics`, `audit_logs`, `platform_admin_actions` |
| Support  | `support_tickets`, `support_messages`                                                                                                                                                                                                   |

**Migrations:** managed via `drizzle-kit`. The convention is documented in [`drizzle/README.md`](./drizzle/README.md) - prefer semantic names (`add_invoice_tax_breakdown`) over auto-generated ones; this is a code-review rule, not enforced.

---

## Environment Variables

See [`.env.example`](./.env.example) for the full annotated list with operator-config notes. Headline groups:

```bash
# ─── Core app ──────────────────────────────────────────────────────────────
NEXT_PUBLIC_APP_URL=
BETTER_AUTH_URL=
BETTER_AUTH_SECRET=
BETTER_AUTH_REQUIRE_EMAIL_VERIFICATION=

# ─── Database ──────────────────────────────────────────────────────────────
NEON_DATABASE_URL=

# ─── Rate limiting (Upstash Redis) - REQUIRED ──────────────────────────────
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=
UPSTASH_REDIS_URL=                # ioredis TCP for SSE pub/sub

# ─── File storage (Cloudinary) ─────────────────────────────────────────────
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

# ─── Email delivery ────────────────────────────────────────────────────────
RESEND_API_KEY=
EMAIL_FROM=
RESEND_REPLY_TO_EMAIL=
RESEND_WEBHOOK_SECRET=            # Svix-style HMAC for bounce/complaint webhook
# Optional EmailJS (takes priority over Resend when set)
EMAILJS_PUBLIC_KEY=
EMAILJS_PRIVATE_KEY=
EMAILJS_SERVICE_ID=
EMAILJS_TEMPLATE_ID=
EMAILJS_TRANSACTIONAL_TEMPLATE_ID=

# ─── Web Push ──────────────────────────────────────────────────────────────
NEXT_PUBLIC_VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=

# ─── OAuth (optional) ──────────────────────────────────────────────────────
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

# ─── Stripe ────────────────────────────────────────────────────────────────
STRIPE_SECRET_KEY=
STRIPE_PUBLISHABLE_KEY=
STRIPE_PRICE_ID_STARTER=
STRIPE_PRICE_ID_PROFESSIONAL=
STRIPE_WEBHOOK_SECRET=

# ─── Bot protection (Cloudflare Turnstile) ─────────────────────────────────
NEXT_PUBLIC_TURNSTILE_SITE_KEY=
TURNSTILE_SECRET_KEY=

# ─── Product analytics (PostHog) ───────────────────────────────────────────
NEXT_PUBLIC_POSTHOG_KEY=          # phc_… project key (NOT a personal API key)
NEXT_PUBLIC_POSTHOG_HOST=

# ─── India GST (optional, only for B2B India) ──────────────────────────────
PLATFORM_GST_STATE_CODE=          # Two-digit state code (e.g. "27" Maharashtra)

# ─── Async background jobs (Inngest, optional) ─────────────────────────────
INNGEST_EVENT_KEY=                # When set, emails enqueue instead of sending sync
INNGEST_SIGNING_KEY=

# ─── Security (CSP rollback switch, leave unset normally) ──────────────────
CSP_REPORT_ONLY=                  # Set to "1" only as emergency rollback

# ─── Cron jobs ─────────────────────────────────────────────────────────────
CRON_SECRET=                      # Bearer token guarding /api/cron/*

# ─── Error tracking ────────────────────────────────────────────────────────
```

---

## Local Setup

```bash
# 1. Install the reviewed lockfile (validated Node.js 24.17.0 / npm 11.13.0)
npm ci

# 2. Copy env template and fill in values
cp .env.example .env

# 3. Apply checked-in migrations, then seed roles + plans
npm run db:setup
npm run db:seed:roles
npm run db:seed:plans
npm run db:seed:platform-admin

# 4. Start dev server
npm run dev
```

`db:setup` applies migrations; it does not regenerate or overwrite auth tables.
For reviewed auth schema changes, see the [auth toolchain procedure](CONTRIBUTING.md#reproducible-auth-tooling-cf-095).

Common scripts:

| Script                                          | Purpose                                 |
| ----------------------------------------------- | --------------------------------------- |
| `npm run dev`                                   | Start Next.js dev server                |
| `npm run typecheck`                             | Run `tsc --noEmit`                      |
| `npm run lint`                                  | Run ESLint                              |
| `npm test`                                      | Run Vitest unit tests                   |
| `npm run test:e2e`                              | Run Playwright E2E suite                |
| `npm run build`                                 | Production build                        |
| `npm run bundle:budget`                         | Per-route bundle-size gate (post-build) |
| `npm run analyze`                               | Build with bundle analyzer              |
| `npm run db:generate -- --name <semantic_name>` | Generate a new Drizzle migration        |
| `npm run db:migrate`                            | Apply pending migrations                |
| `npm run db:studio`                             | Open Drizzle Studio                     |

---

## Deployment

**Platform:** Vercel (serverless)
**Database:** Neon PostgreSQL
**Cache / Pub-Sub:** Upstash Redis
**File Storage:** Cloudinary
**Domain:** client-flow.in (GoDaddy → Vercel DNS)

Per-route function configuration in [`vercel.json`](./vercel.json):

- `regions: ["bom1"]` (Mumbai pinning for the India audience)
- `functions.maxDuration` per route family (30 s billing webhook, 60 s PDF/exports, 300 s crons)
- Function limits are source configuration, not proof of active external schedules; use the canonical cron inventory and private operating evidence in the operations runbook.

Authentication sessions and domain state persist in PostgreSQL. Redis supports admission decisions, pub/sub and other ephemeral coordination; optional Inngest delivery requires its own configuration. Scaling still depends on database/provider capacity, concurrency limits, scheduler activation and recovery controls. This review did not inspect hosted provider settings.

---

## System Design Notes

**Multi-tenancy:** Tenant-owned domain services apply organization scope and server-side permissions. Auth/global/admin paths have distinct policy boundaries. RLS is disabled; source-level predicates are not evidence of a deployed RLS policy. See the maintained tenant and workspace guides.

**Event-driven internals:** Domain events table captures business events. A job queue handles asynchronous work (notification delivery, webhook dispatch) with deduplication, scheduling, and distributed locking. The Inngest queue (when configured) handles email send asynchronously so a slow Resend doesn't propagate into request latency.

**Billing boundaries:** Stripe integration, subscription/invoice services and receipt/recovery logic exist in this shared application and database. Extracting a service would require a separate ownership, transaction and contract design. The Stripe adapter's circuit policy does not prove provider availability or a completed payment/refund flow.

**Email provider flexibility:** A single `sendEmail()` function routes to EmailJS or Resend based on environment configuration - no call sites need to change when switching providers. Suppression and per-category opt-out checks happen before send; critical modules (auth / billing / security) bypass both. With Inngest configured, `sendEmail()` enqueues; the worker calls `sendEmailNow()` which runs the same checks.

**SSE + polling:** Notification hooks combine SSE with a 30-second foreground polling interval. Identity transitions retire connections and caches. Polling can recover persisted notifications after reconnection; browser suspension, network failures and provider delivery still limit timeliness.

**Security layers:** Rate limiting at middleware (per-IP + per-API-key), RBAC at service layer, tenant scoping at query layer, defence-in-depth tenant assertions in detail fetchers, optional Postgres RLS as a fourth layer, HMAC signing on webhooks (in and out), hashed storage for API keys, composite FK constraints at database layer, full security-header set including enforcing CSP.

**Observability:** Request correlation IDs are forwarded across handlers and stamped on structured JSON log lines. The `runCron` wrapper logs failures with the cron name and elapsed time. The self-hosted status page provides synthetic and signal-based probes, automatic incidents, uptime history, and email subscriptions.

---

## Status page

A self-hosted public status page lives at the `status.<host>` subdomain (production: `status.client-flow.in`, dev: `status.localhost:3000`). Middleware rewrites `status.<host>/*` to the internal `/status/*` route group; the URL bar stays on the subdomain. Owner can post incidents from `/admin/status/incidents` and manage components from `/admin/status/components`.

### One-time setup

1. **DNS**: add a CNAME record `status` → `cname.vercel-dns.com` (or the per-project hostname Vercel shows). Add `status.client-flow.in` as a domain in the Vercel project. SSL is auto-issued.
2. **Env vars** (Vercel production):
   - `NEXT_PUBLIC_STATUS_URL=https://status.client-flow.in` (optional; defaults to the hardcoded subdomain in production).
   - `STATUS_MONITORING_API_KEY=<key>` — used by the public-API probe. Create a dedicated organization in `/admin/organizations`, generate an API key for it in `/admin/api-keys`, and put the value here.
   - `STATUS_HEARTBEAT_EMAIL=<dev/null inbox>` (optional) — destination for the daily heartbeat that keeps the email-delivery signal fresh on low-traffic days.
3. **Seed components**: `npm run db:seed:status-components` creates the seven default components with probe configs (idempotent — re-run after probe-config edits).
4. **Cron jobs** (cron-job.org or any external scheduler hitting POST with `Authorization: Bearer $CRON_SECRET`):
   - `ClientFlow Status Probe` → `/api/cron/status-probe`, every minute
   - `ClientFlow Status Daily Rollup` → `/api/cron/status-daily-rollup`, daily ~02:00 UTC
   - `ClientFlow Status Email Heartbeat` → `/api/cron/status-email-heartbeat`, daily

### Schema

Eight tables (see `db/schemas/status.ts`):

- `status_components` — services we monitor with a discriminated `probeConfig` JSONB (`http` / `stripe_balance` / `signal`)
- `status_check_results` — minute-cadence raw probes (90-day retention)
- `status_check_daily_rollups` — per-day aggregates with uptime in basis points (powers the 90-day bar)
- `status_service_signals` — heartbeat keys (`email_send_success`, `stripe_webhook_received`) bumped from inside live code paths
- `status_incidents` — slug-keyed, with scheduled-maintenance fields and `is_auto_opened` flag
- `status_incident_updates` — chronological timeline with state-at-post
- `status_incident_components` — m2m
- `status_subscribers` — public email list with random-token verification + HMAC unsubscribe + per-recipient throttle

### Operator workflows

- **Open an incident**: `/admin/status/incidents` → "New incident". Pick affected components, impact, initial state + body. Email goes out to verified subscribers automatically.
- **Post an update**: open the incident, choose the new state in the "Post update" form. State transitions: `investigating` → `identified` → `monitoring` → `resolved`.
- **Resolve**: separate "Resolve incident" button; optional resolution note becomes the final timeline entry; `resolved_at` is stamped.
- **Schedule maintenance**: same "New incident" form, check "This is scheduled maintenance", pick start + end. Component bars overlay blue/sky during the window via the maintenance-overlay logic in the rollup.
- **Auto-incidents**: when a component opted into `autoOpenIncidentAfterMin` has been in `outage` for that many minutes, the prober opens an incident automatically (slug `auto-<component>-<timestamp>`, `is_auto_opened: true`). De-duped on slug to prevent overlapping creates.

### Honest tradeoff

The app-hosted status page shares the application's runtime/database failure domain. CF-094 adds an opt-in external probe and standalone emergency page; independent publication, workflow activation and delivered-alert evidence remain pending. Local fixture outages are not proof of a real hosted outage or notification delivery. Follow the [independent communication runbook](docs/OPERATIONS_RUNBOOK.md#independent-outage-detection-and-emergency-communication-cf-094).

---

## Documentation

- [Maintained documentation index](docs/README.md)
- [Current system architecture](docs/SYSTEM_ARCHITECTURE.md)
- [Dated feature/evidence matrix and release limitations](docs/PRODUCTION_EVIDENCE.md)
- [Operations runbook](docs/OPERATIONS_RUNBOOK.md)
- [Production issue register](CLIENTFLOW_PRODUCTION_ISSUES.md)
- [Dated repository review](docs/repository-context-review-2026-11-18.md)
- [Publication and tracking policy](docs/DOCUMENTATION_POLICY.md)
- [RLS staged rollout](scripts/rls/README.md), [migration procedure](drizzle/README.md), [contributing](CONTRIBUTING.md), and [changelog](CHANGELOG.md)
