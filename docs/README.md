# ClientFlow documentation

[Encrypted Stripe plan mappings and account setup](STRIPE_PLAN_SETUP.md) covers
the encryption-key rollout, existing-row conversion and verified account linking.

[UTC business timestamp policy (CF-106)](UTC_TIMESTAMP_POLICY.md) documents
database clock semantics, migration rollout and historical-data review.

Start with [current architecture](SYSTEM_ARCHITECTURE.md), the [operations runbook](OPERATIONS_RUNBOOK.md), and the [production issue register](../CLIENTFLOW_PRODUCTION_ISSUES.md). The register records unresolved issues and external verification still pending; older aggregate readiness scores are not current release evidence.

Only files selected in [the publication manifest](published-docs.json) are intended for GitHub. [Publication policy](DOCUMENTATION_POLICY.md) explains review, tracking and clean-clone checks. Older local drafts/audits stay excluded.

For monitoring freshness, automated incident recovery, operator takeover and migration requirements, see [Status recovery](STATUS_RECOVERY.md).

The [dated feature/evidence matrix](PRODUCTION_EVIDENCE.md) distinguishes supported
source capabilities, observed local results, failed/skipped checks and pending
production verification. It replaces aggregate readiness scores as the release
evidence entry point.

## Maintained guides

| Guide                                                                                 | Status                                 |
| ------------------------------------------------------------------------------------- | -------------------------------------- |
| [Account erasure and retained workspace data (CF-072 / CF-073)](ACCOUNT_ERASURE.md)   | Maintained implementation/policy guide |
| [Account lifecycle and session eligibility](ACCOUNT_LIFECYCLE_POLICY.md)              | Maintained implementation/policy guide |
| [API error contract (CF-047)](API_ERROR_CONTRACT.md)                                  | Maintained implementation/policy guide |
| [API mutation idempotency](API_IDEMPOTENCY_POLICY.md)                                 | Maintained implementation/policy guide |
| [API-key access policy (CF-021)](API_KEY_ACCESS_POLICY.md)                            | Maintained implementation/policy guide |
| [API rate limits (CF-056)](API_RATE_LIMITS.md)                                        | Maintained implementation/policy guide |
| [Billing event execution](BILLING_EVENT_EXECUTION.md)                                 | Maintained implementation/policy guide |
| [Billing event ordering and deferred recovery](BILLING_EVENT_ORDERING.md)             | Maintained implementation/policy guide |
| [Bounded authenticated uploads (CF-043)](BOUNDED_UPLOADS.md)                          | Maintained implementation/policy guide |
| [Browser authentication state protection (CF-080)](BROWSER_AUTH_STATE.md)             | Maintained implementation/policy guide |
| [Database business invariants (CF-060)](DATABASE_BUSINESS_INVARIANTS.md)              | Maintained implementation/policy guide |
| [Database release, recovery and migration CI (CF-082 / CF-083)](DATABASE_RELEASES.md) | Maintained implementation/policy guide |
| [Database transactions](DATABASE_TRANSACTIONS.md)                                     | Maintained implementation/policy guide |
| [Deployment content security policy (CF-045 / CF-046)](DEPLOYMENT_CSP.md)             | Maintained implementation/policy guide |
| [Desktop artifact identities (CF-078)](DESKTOP_ARTIFACTS.md)                          | Maintained implementation/policy guide |
| [Desktop external-browser policy (CF-077)](DESKTOP_EXTERNAL_OPEN.md)                  | Maintained implementation/policy guide |
| [Desktop trusted navigation (CF-076)](DESKTOP_NAVIGATION.md)                          | Maintained implementation/policy guide |
| [Signed desktop release candidates (CF-079)](DESKTOP_SIGNING.md)                      | Maintained implementation/policy guide |
| [Published documentation policy (CF-081)](DOCUMENTATION_POLICY.md)                    | Maintained implementation/policy guide |
| [Shared creation commands (CF-052)](DOMAIN_COMMANDS.md)                               | Maintained implementation/policy guide |
| [Durable domain delivery (CF-040)](DOMAIN_OUTBOX.md)                                  | Maintained implementation/policy guide |
| [History pagination (CF-055)](HISTORY_PAGINATION.md)                                  | Maintained implementation/policy guide |
| [Manual invoice validation (CF-033)](INVOICE_INPUT_VALIDATION.md)                     | Maintained implementation/policy guide |
| [Manual invoice lifecycle (CF-034)](INVOICE_LIFECYCLE.md)                             | Maintained implementation/policy guide |
| [Local table URL filters (CF-069)](LOCAL_TABLE_FILTERS.md)                            | Maintained implementation/policy guide |
| [Application logging privacy (CF-075)](LOGGING_PRIVACY.md)                            | Maintained implementation/policy guide |
| [Manual invoice numbering (CF-032)](MANUAL_INVOICE_NUMBERING.md)                      | Maintained implementation/policy guide |
| [Manual invoice tax snapshots (CF-035)](MANUAL_INVOICE_TAX.md)                        | Maintained implementation/policy guide |
| [Monthly usage counters](MONTHLY_USAGE.md)                                            | Maintained implementation/policy guide |
| [Mutation results and notification delivery (CF-041)](MUTATION_DELIVERY_BOUNDARY.md)  | Maintained implementation/policy guide |
| [Task mutation limits (CF-050)](MUTATION_LIMITS.md)                                   | Maintained implementation/policy guide |
| [Operations entry runbook](OPERATIONS_RUNBOOK.md)                                     | Maintained implementation/policy guide |
| [Outbound network policy (CF-020)](OUTBOUND_NETWORK_POLICY.md)                        | Maintained implementation/policy guide |
| [Bounded pagination (CF-048)](PAGINATION_POLICY.md)                                   | Maintained implementation/policy guide |
| [Personal-data export inventory (CF-074)](PERSONAL_DATA_EXPORT.md)                    | Maintained implementation/policy guide |
| [Project asset ownership (CF-042)](PROJECT_ASSET_OWNERSHIP.md)                        | Maintained implementation/policy guide |
| [Provider composition (CF-067)](PROVIDER_COMPOSITION.md)                              | Maintained implementation/policy guide |
| [Provider invoice identity](PROVIDER_INVOICE_IDENTITY.md)                             | Maintained implementation/policy guide |
| [Session and workspace query isolation (CF-061)](QUERY_CACHE_ISOLATION.md)            | Maintained implementation/policy guide |
| [Atomic quota admission](QUOTA_ADMISSION.md)                                          | Maintained implementation/policy guide |
| [Rate-limit Redis resilience (CF-058)](REDIS_RESILIENCE.md)                           | Maintained implementation/policy guide |
| [Browser request cancellation (CF-070)](REQUEST_CANCELLATION.md)                      | Maintained implementation/policy guide |
| [Search history privacy (CF-063)](SEARCH_HISTORY_PRIVACY.md)                          | Maintained implementation/policy guide |
| [Human session access policy](SESSION_ACCESS_POLICY.md)                               | Maintained implementation/policy guide |
| [Sign-in protection (CF-057)](SIGN_IN_PROTECTION.md)                                  | Maintained implementation/policy guide |
| [Sign-out cache and stream lifecycle (CF-062)](SIGN_OUT_LIFECYCLE.md)                 | Maintained implementation/policy guide |
| [Project storage lifecycle (CF-044)](STORAGE_LIFECYCLE.md)                            | Maintained implementation/policy guide |
| [Subtask creation and quota policy (CF-038)](SUBTASK_QUOTA_POLICY.md)                 | Maintained implementation/policy guide |
| [Current system architecture](SYSTEM_ARCHITECTURE.md)                                 | Maintained implementation/policy guide |
| [Atomic task assignee replacement (CF-036)](TASK_ASSIGNEE_REPLACEMENT.md)             | Maintained implementation/policy guide |
| [Task ownership model (CF-037)](TASK_ASSIGNMENT_MODEL.md)                             | Maintained implementation/policy guide |
| [Task-detail composition (CF-068)](TASK_DETAIL_COMPOSITION.md)                        | Maintained implementation/policy guide |
| [Atomic task-card reordering (CF-039)](TASK_REORDERING.md)                            | Maintained implementation/policy guide |
| [Tenant isolation boundaries (CF-053)](TENANT_ISOLATION.md)                           | Maintained implementation/policy guide |
| [Turnstile recovery (CF-071)](TURNSTILE_RECOVERY.md)                                  | Maintained implementation/policy guide |
| [Webhook mutation validation (CF-049)](WEBHOOK_VALIDATION.md)                         | Maintained implementation/policy guide |
| [Explicit workspace context (CF-051)](WORKSPACE_CONTEXT.md)                           | Maintained implementation/policy guide |
| [Work query performance (CF-054)](WORK_QUERY_PERFORMANCE.md)                          | Maintained implementation/policy guide |

## Dated reference evidence

- [Repository context review, 2026-11-18](repository-context-review-2026-11-18.md): historical source review, superseded where the current issue register records fixes.
- [CF-054 query evidence](performance/CF054_QUERY_EVIDENCE.json): sanitized synthetic benchmark evidence, not live production data or a current performance guarantee.

Feature guides preserve their own validation dates and limitations. Credentials, provider exports and private test/incident artifacts are never documentation inputs. Native desktop artifact/signing/lifecycle checks remain pending as recorded in [artifact verification](DESKTOP_ARTIFACTS.md) and [signing](DESKTOP_SIGNING.md).
