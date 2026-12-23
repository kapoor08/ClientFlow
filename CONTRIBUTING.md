# Contributing to ClientFlow

Thanks for the interest. This doc is the short version of how we work day to
day - what to install, how to make a change, and how to get it merged.

## 1. Local setup

```bash
git clone <repo>
cd clientflow
npm ci
cp .env.example .env              # fresh clone only; fill values privately
npm run db:migrate                 # applies any pending migrations
npm run dev                        # http://localhost:3000
```

You need:

- **Node 24.17.0 and npm 11.13.0** are the validated toolchain for the current lockfile, including the hosted auth and macOS checks. Workflow source currently mixes Node versions; reproduce each job using its explicit version rather than assuming all CI uses Node 22.
- **A compatible database target.** The application uses Neon HTTP queries and its WebSocket migration driver. Disposable local tests use PostgreSQL 17 with reviewed loopback transport bridges; a generic PostgreSQL URL alone does not establish application compatibility. See [database testing](docs/DATABASE_TRANSACTIONS.md).
- **Provider configuration** depends on the feature and environment. Do not
  assume every missing provider key is silently skipped; production admission
  fails closed where documented. See the [operations runbook](docs/OPERATIONS_RUNBOOK.md)
  and `.env.example`. Keep private values out of documentation and test artifacts.

## 2. Branching

- Use pull requests for `main`. Maintainers must configure branch protection
  and required checks; these administrative settings are not proved by source files.
- Branch off `main` for everything: `feat/short-name`, `fix/short-name`,
  `chore/short-name`. The prefix matches the commit type (see below).
- Keep branches short-lived. Open the PR while the work is still small.

## 3. Commits

We use **Conventional Commits** (`feat:`, `fix:`, `chore:`, `refactor:`,
`docs:`, `test:`, `perf:`, `build:`, `ci:`). commitlint runs in a Husky
`commit-msg` hook and rejects anything that doesn't parse.

Examples:

```
feat(billing): in-app proration preview before plan upgrade
fix(webhook): clear dunning state on invoice re-pay
refactor(time-entries): extract org-wide listing into server module
chore(deps): bump posthog-js to 1.234.0
```

Optional `BREAKING CHANGE:` footer when the change moves a public surface
(API path, response shape, env var rename).

## 4. The gate

### Development handoff for people and agents

Use the same sequence for a human change or an agent-assisted change:

1. **Define:** describe the user-visible outcome, acceptance criteria and affected
   boundaries. Inspect the current branch, staged/unstaged work and CI failure
   before changing files. Keep unrelated work intact.
2. **Implement:** make a bounded change and run focused checks as feedback. Keep
   tests behavioral; preserve authorization, isolation and failure handling.
3. **Verify:** run the applicable complete gates on the final source in an owned
   synthetic environment. Reuse a stable dependency installation only while its
   lockfile matches. Preserve the original failure when investigating a retry.
4. **Review:** compare the final diff with acceptance criteria and the matrix
   below. Check for accidental test weakening, secrets and omitted recovery cases.
   Record any gate that could not run and its actual blocker.
5. **Handoff:** record source identity, command exit results and private evidence
   paths. Review/stage only when requested. After an authorized push, assess all
   applicable checks for the current PR revision, including the merge result.
   Passing local checks is a preflight, not a guarantee of hosted CI success.

For a larger task, the coordinator can use these roles when delegation is
authorized. The planner supplies the acceptance/check matrix; the implementer
owns specified source files; the verifier exercises the resulting behavior; the
reviewer challenges the diff and evidence. Roles may be sequential in one agent.
Parallel agents need separate file ownership or worktrees and must return the
tested revision and exact results. Do not let one agent edit inputs while another
claims to verify them. Run Lighthouse without concurrent compilation or test load.
These are working responsibilities, not provisioned background agents.

| Changed boundary                                                                   | Additional verification before handoff                                                                                                                                                        |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maintained application or test source                                              | Focused regression, full app/desktop and test typechecks, full lint, unit coverage, mutation probes, production build and bundle budget; use the complete `verify` job as the source of truth |
| Public pages or shared layouts/providers, motion, fonts, CSS, consent or analytics | Production CSP browser test and both complete Lighthouse profiles; all five routes and three runs per route, plus relevant responsive/navigation browser flows                                |
| Authentication, permissions, sessions, tenant boundaries or API admission          | Critical browser authorization matrix, relevant real-database regressions and affected authenticated E2E journeys                                                                             |
| Schema, SQL, transactions, billing, quotas or background state                     | Migration drift check, real migration execution, application DB suite and transaction regressions; rehearse release/restore requirements separately                                           |
| Dependencies, lockfile, CI or desktop tooling                                      | Exact locked installation, dependency/action policy and the affected browser/native artifact workflows                                                                                        |
| Documentation or repository instructions                                           | Publication inventory/link checks, formatting and final diff review; do not run unrelated application suites solely for prose changes                                                         |

This matrix adds scope; it does not remove the existing required GitHub jobs or
replace their full command lists. `npm run test:all:local` covers unit coverage
and PostgreSQL suites only. It does not establish a passing build, Lighthouse,
CSP, critical browser, dependency audit, Redis, native signing or deployed-service
result. See the workflow files for current tool versions and prerequisites.

For every handoff record:

- Base/head commit and whether tested inputs include uncommitted changes. For an
  isolated snapshot also retain its source/lock digests. Local evidence from a
  different tree must not be attributed to the proposed release.
- Commands with pass/fail/blocked status, evidence locations and the first failing
  stage. Redact provider data and credentials; keep raw test artifacts private.
- Remaining hosted checks and any manual browser, MFA, provider or native steps.

GitHub's `pull_request` checkout normally tests a synthetic merge with the base
branch; a passing `push` run therefore does not replace a failed PR run. Inspect
the event and checked-out SHA before comparing results. See [GitHub's event
reference](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows).

For a Lighthouse failure, download the run's `public-quality-mobile` or
`public-quality-desktop` artifact. Compare the failed route's three raw reports,
median metrics, traces, JavaScript requests and runner/browser versions. The job
summary displays budget breaches; JSON/HTML reports remain the detailed evidence.
Classify build/setup failure separately from missing reports and real budget
breaches. Local hardware differences limit comparisons with hosted measurements.
Do not select the best repetition, drop routes, lower thresholds or retry until
one run passes. Aim for performance headroom above the required 85 rather than
optimizing exactly to that boundary. This is an engineering target, not a changed
gate. [Lighthouse documents score variability](https://developer.chrome.com/docs/lighthouse/performance/performance-scoring).

Keep the PR open until applicable required checks pass on its current revision.
Repository branch protection and Vercel promotion settings are external controls:
this guide does not configure them. Preview success is not production acceptance;
production deployment and migrations retain their separate authorization and
release procedure.

### Isolated verification snapshot (CF-098)

Use a clean Linux or NTFS checkout for installation and production builds. The
original Windows FAT32 workspace has filesystem limitations. Avoid reinstalling
dependencies in a working directory another process is changing. First reconcile
intentional manifest/lockfile changes; `npm ci` must consume that exact graph.

`npm run verify:snapshot` checks root dependency-spec agreement with the v3
lockfile and copies Git-visible maintained files into a new system-temp
`clientflow-cf098-*` directory. It rejects private environment, browser-state,
key, generated and escaping paths, verifies source hashes before/after copying,
and writes an ignored `test-results/verification/snapshot.json` pointer. This
copies uncommitted source too; it is not an immutable release checkout or a
content-based secret scanner. Review the source inventory before using it.
The command does not install packages, execute checks or claim a passing result.

In that owned directory, run `npm ci --ignore-scripts --no-audit --no-fund` and
the checks below with a controlled environment and synthetic build configuration.
Do not copy application `.env` files or inherit production credentials. Where a
check needs Git history, prefer a clean checkout with history; a temporary fixture
commit is sufficient only for local inventory checks, not changed-module or
publication evidence. Lifecycle scripts remain disabled in the recorded CF-098
installation; native desktop packaging requires its own installation/evidence.

`npm run build` selects Webpack explicitly to match the maintained Next config.
The status sitemap executes at request time because its incident data requires
the database; production builds must not query a live incident database.

With a disposable PostgreSQL service configured for the existing local harness,
`CLIENTFLOW_DATABASE_TESTS=1 npm run test:integration:local` executes the full
transaction suite in a newly created, migrated owned database. On PowerShell set
`$env:CLIENTFLOW_DATABASE_TESTS='1'` before invoking npm. Optionally set
`CLIENTFLOW_DATABASE_TEST_PORT` (default `5432`). It uses the real Neon adapter
through a loopback transport gateway, seals the worker environment, rejects target
overrides and drops its database in `finally`. It never selects the application's
configured database. The four Redis-specific integration cases retain their
separate opt-in and are skipped by this PostgreSQL runner; no live Redis result
is inferred. External providers in these tests remain fixtures. CI runs
this suite alongside `node scripts/database-tests/run.mjs`; provider/hosted release checks remain
separate. See [database prerequisites](docs/DATABASE_TRANSACTIONS.md#real-client-database-gate-cf-084).

### Faster local feedback (CF-099)

Install once in a stable NTFS/Linux checkout, and reuse that installation while
the dependency lockfile is unchanged. First run the affected unit graph while
editing:

```bash
npm run test:related -- server/invoices.ts server/client-portal.ts
# File authorization changes (CF-100):
npm run test:related -- server/files.ts server/files/access.ts server/files/content.ts components/tables/FilesTable.tsx
```

This is an edit-time check; dynamic dependencies can require explicitly named
test files. Once focused regressions pass, run the complete local test command:

```powershell
$env:CLIENTFLOW_DATABASE_TESTS = '1'
# Optional: set CLIENTFLOW_DATABASE_TEST_PORT for your disposable localhost service.
npm run test:all:local
```

It runs full unit coverage, the real-client application database suite and all
PostgreSQL transaction files, stopping at the first failed command. It strips
inherited application credentials and accepts no test filters. Each database
suite provisions and drops its own migrated database. Timings and exit codes are
saved to ignored `test-results/verification/test-all-local.json`; a failed or
interrupted attempt is not a passing baseline. Redis-only, browser and native
desktop/provider suites remain separate and must not be inferred from this run.
Run long checks in a normal terminal so restarting the editor/agent does not
terminate the test process. When Windows sandbox/background accounts differ,
the runner scopes Git's ownership allowance to this exact checkout in the child
environment; it does not alter global Git configuration or trust other paths.

The loopback test gateway now reuses at most 16 PostgreSQL connections and
executes `DISCARD ALL` before releasing a connection or replying. A failed reset
destroys that connection. Real SQL, errors, transaction boundaries, read-only
batches and concurrency assertions remain in use. A real-database regression
checks that the same backend is reused without retaining session values, also
after rollback. Production database transports are unchanged.

Transaction files run with two workers because each owns a distinct schema.
The separate application database suite stays serialized because its global
queue recovery cases share a database. Run full coverage and the other gates
once against the final change, after focused checks pass.

Preserve the command report and log when a stage fails. Diagnose the failed
test file alone before repeating expensive stages, for example:

```bash
npm test -- tests/unit/lint-policy.test.ts --maxWorkers=1
```

A successful targeted retry does not make the failed complete command green.
Record the original failure and the retry separately. Completed unaffected
checks can inform diagnosis; release evidence must still meet the required gates.

Every PR must pass:

```bash
npm run typecheck
npm run typecheck:tests
npm run lint
npm run lint:prove
npm run test:coverage
npm run coverage:report
npm run coverage:prove
npm run security:actions
npm run security:prove
npm run security:audit
npm run build
```

`.github/workflows/ci.yml` runs these checks and the CF-087 critical browser gates. The broader `npm run test:e2e` suite requires `CLIENTFLOW_E2E_TESTS=1` and disposable local PostgreSQL; its runner provisions a separate app/database and rejects supplied application targets or account credentials. See [isolated E2E setup](docs/BROWSER_AUTH_STATE.md#isolated-e2e-setup-cf-088) for commands and state cleanup. It never reuses the working dev server.

Browser and Lighthouse jobs pin Ubuntu 24.04 to keep measurements reproducible.
The quality workflow pins Lighthouse CI 0.16.1 (Lighthouse 13.6.0). The previous
action bundled Lighthouse 12.6; its simulated timings were incompatible with
the current browser traces in the local comparison. Collection, assertions and
the independent report gate retain the same routes, repetitions and thresholds.
Playwright 1.60.0 fixes ZIP extraction hangs seen with older Playwright on Node
24.16+. Browser installation has a five-minute step limit so setup stalls cannot
consume the entire test job. Upgrade the runner only after validating browser
installation and the full browser suites. The shared isolated-app copier
must include application type contracts under `types/`; a missing contract can
fail Lighthouse's production build before any measurements exist. Diagnose the
first failed collection step before interpreting the later missing-report error.

Public-page headings render visibly on the server. Session/role lookup suspends
only the header. Loading fallbacks belong to the protected/admin route trees;
a root loading boundary hides otherwise ready public content in a streamed segment.
The mobile homepage keeps
the hero and preview static and defers layout below the hero. Its pricing query
has a separate Suspense boundary, and Geist has an explicit font preload and
optional font display to avoid late text repaints. ScrollTrigger loads only for
eligible desktop motion. The GSAP engine itself also loads only for eligible desktop
viewports; compact FAQ and workflow interactions keep their native/static behavior.
Number widgets send plain server/mobile values and mount reel
markup only for desktop motion. The consent banner's initial choice comes from
the request cookie so first-visit text is present before hydration. The analytics
SDK loads only with a configured public key and analytics consent. Keep the mobile performance budgets and
the pessimistic color-contrast assertions enabled when changing motion or colors.

The anonymous header loads authenticated account controls on demand. The root
query provider uses the same shared defaults as authenticated scopes without
importing their session guard into the anonymous bundle.
The header reads identity with the authentication policy; workspace-feature
authorization remains on workspace entry points. Browser fixtures keep the
no-workspace `gate-onboarding` account separate from `gate-fresh` (a workspace
eligible for its first trial), and platform checks complete MFA before testing
their authorization result.

The real-client DB suite permits only the explicit request/cache/provider fixtures
listed in `scripts/database-tests/mock-policy.mjs`. These cover three action/provider
suites; database clients, schemas, SQL results and domain services cannot be mocked.
The session entry-point inventory includes the platform page guard, denied-access
screen and MFA enrollment page with their distinct reviewed purposes.

macOS artifact verification jobs use `macos-15-intel` for both targets to avoid
the ARM hosted-runner acquisition failures. The thin shell ships no native addons;
electron-builder packages the requested Electron architecture, and the macOS verifier
mounts each DMG and requires the matching `lipo` architecture. This verifies ARM
packaging on Intel, not execution on Apple Silicon. Native ARM runtime testing remains
a separate release check. This validation workflow skips rebuilding excluded web-app
native dependencies. Increasing a job timeout does not fix runner acquisition.

Quality artifacts explicitly include the allowlisted reports under `.lighthouseci`.
Hidden-directory uploads must remain enabled there so failures retain individual
Lighthouse JSON/HTML reports as well as the policy summary.

CI also provisions disposable PostgreSQL 17 for migration execution and real-client database regressions. Run `npm run typecheck:transactions` for these test types. The [real-client database guide](docs/DATABASE_TRANSACTIONS.md#real-client-database-gate-cf-084) documents the opt-in runner, local service prerequisites and evidence limits; unit-test DB aliases do not apply to that suite.

### Dependency security gate (CF-090)

CI calls a blocking dependency/action policy workflow, also run daily. It audits
the complete locked dependency graph, including development tools, and rejects
untriaged, overdue and unexcepted high/critical findings. Action references are
pinned to full commits and updated through reviewed Dependabot PRs. See the
[dependency policy and current triage](DEPENDENCY_SECURITY.md#cf-090-audit-triage)
for deadlines, exact-scope exceptions, command exit codes and current findings.
The December 8 audit currently blocks a high `tar` finding in desktop tooling;
the gate must remain red until compatible remediation or an explicitly reviewed
eligible exception. A registry outage also fails the gate.

### Lint correctness and warning debt (CF-091)

`npm run lint` scans all maintained source through the real ESLint configuration
and checks `scripts/lint/warning-budget.json`. React hook order, dependencies,
immutability, purity, refs, static component identity and effect-state rules are
errors. Unused disable comments are errors too. A correctness error fails the gate
regardless of the warning register. `no-explicit-any` is an error except in eight
explicitly listed legacy field-array adapters; their existing type debt remains
visible as warnings. These exceptions do not relax React correctness rules.

The reviewed warning baseline is **32 warnings in 14 file/rule buckets**. New
files, rule categories or counts fail. Fixing a warning also fails against a stale
bucket: reduce its count or remove its entry in the same PR. Do not regenerate or
increase the register to make new warnings pass. Any necessary policy expansion
needs explicit review and a concrete reason. Buckets constrain counts, not exact
diagnostic identity; replacing a warning with another in the same bucket still
needs code review. This baseline records remaining cleanup, not zero-warning
readiness.

Use `npm run lint:raw -- <paths>` for focused ESLint diagnostics. The full gate
accepts no scope/rule overrides. Local `lint-staged` remains a focused formatter
and ESLint check; run the full policy before submitting a PR. Its counts-only
policy report is saved to ignored `test-results/lint/policy-report.json`; failed
or unavailable scans cannot leave a previous successful policy report.

Some existing components initialize drafts from asynchronous queries, reset
request state, or hydrate browser-only capabilities after a neutral server
render. New exceptions suppress only the flagged statement with a reason;
existing exceptions remain limited to their synchronization statement/effect.
They do not disable a correctness rule for a whole component or directory.
The Tiptap exception covers library registration of deferred suggestion callbacks,
whose ref reads happen during editor events. Review any new suppression as code;
unused-suppression checking cannot prove the truth of its explanation.

Generated nested `.next` output and desktop build/package output are excluded.
Maintained browser fixture sources, tests, scripts, hooks and app components stay
in scope. CI runs `npm run lint:prove` after a passing full lint: an in-memory
valid-hook fixture must exit 0, while an otherwise valid conditional hook must
exit 1 with exactly a `react-hooks/rules-of-hooks` **error**. Parser/config failures
or warning-only results do not satisfy the proof. It writes no temporary source.

### Mobile and desktop public quality gate (CF-092)

Main PR/push CI calls `.github/workflows/lighthouse.yml`. The same workflow runs
nightly and on manual dispatch. Both matrix profiles are blocking, with no
`continue-on-error`; one profile failing does not cancel collection for the other.
Select the resulting checks as required checks in GitHub after their first hosted
run. Repository protection settings are an administrator action, not established
by this source change.

The existing pinned Lighthouse action measures the real `/`, `/pricing`,
`/features`, `/about` and `/contact` routes. Each profile collects three runs per
route, for 30 reports across mobile and desktop. Desktop uses the desktop preset;
mobile uses the default mobile emulation. Both use simulated throttling.

| Budget                   | Mobile      | Desktop     | Aggregation per route |
| ------------------------ | ----------- | ----------- | --------------------- |
| Performance score        | >= 0.85     | >= 0.85     | Median of three       |
| Accessibility score      | >= 0.95     | >= 0.95     | Median of three       |
| Best practices score     | >= 0.90     | >= 0.90     | Median of three       |
| SEO score                | >= 0.95     | >= 0.95     | Median of three       |
| First contentful paint   | <= 2,000 ms | <= 2,000 ms | Median of three       |
| Largest contentful paint | <= 2,500 ms | <= 2,500 ms | Median of three       |
| Total blocking time      | <= 300 ms   | <= 300 ms   | Median of three       |
| Cumulative layout shift  | <= 0.1      | <= 0.1      | Median of three       |

These initial enforced thresholds preserve the previous desktop values and apply
them to mobile too. They are **not a measured passing application baseline** or a
field-performance guarantee. Review initial hosted distributions before claiming
stability. If runner noise is demonstrated, propose a documented budget change
with representative repeated evidence; do not silently relax thresholds or ignore
failures. Medians are calculated independently for each metric and route, rather
than selecting the best run or averaging unrelated pages.

Contrast, document title/language, image alternatives, form labels, button names
and link names must pass in **every** repetition. Genuine not-applicable audits
are allowed; missing audits fail. Unlike the older broad E2E scans, this policy
does not disable contrast. Lighthouse's automated score is partial accessibility
evidence; it does not certify WCAG conformance or authenticated application flows.
See the upstream [assertion and aggregation semantics](https://googlechrome.github.io/lighthouse-ci/docs/configuration.html#assert).

`scripts/quality/policy.cjs` is shared by `.lighthouserc.cjs` and the report checker,
so their thresholds cannot drift independently. A second gate requires exactly
three fresh reports per expected route/profile, checks emulation/throttling,
rejects duplicates, redirects and runtime failures, and rejects missing/invalid
measurements. Reports older than 24 hours or more than five minutes ahead fail.
Exit codes are 0 for passing budgets, 1 for a measured breach and 2 for unavailable
or malformed evidence. Collection failures and missing evidence also keep CI red.

```sh
npm run quality:prove
npm run quality:check -- mobile .lighthouseci
npm run quality:check -- desktop .lighthouseci
```

The proof invokes the actual checker with owned synthetic reports for each
profile. Clean reports must return 0, a deliberate 10-second LCP breach must return
1 with that breach in the report, and a page-load error must return 2. Synthetic
outputs stay in their temporary directory and cannot replace real measurements.
The checker commands require freshly collected reports for the selected profile.
CI supplies Lighthouse via the reviewed action; no new root dependency or
unversioned local `npx` download is added.

The collector owns `quality:serve`, which requires `CLIENTFLOW_QUALITY_TESTS=1`
and a disposable local PostgreSQL service with the test credentials documented in
the database guide. It reuses the CF-087/088 ownership safeguards: random database,
local SQL gateway, synthetic seed, copied byte-identical app sources without `.env`
files, sanitized child environment, fixed `127.0.0.1:3187` target and a random
identity check. It builds with `next build --webpack` and serves with `next start`;
development-server scores are never substituted. Only the owned transport routes
Neon SQL to local PostgreSQL; application query results are real. Three synthetic
plans exercise pricing cards. Analytics/challenge integrations are disabled and
provider keys are inert placeholders. Redis configuration passes startup syntax
validation only; Redis connectivity and authenticated/API flows are outside these
public-route measurements. An unexpected provider/API failure is not converted
into a passing report.

The readiness marker is emitted only after the production server and all five
routes return successfully. Normal collector teardown stops the owned server and
drops its database. Forced termination can leave an owned local fixture requiring
investigation; CI's service container is disposable. Never point this harness at
application data or reuse a working development server.

Reports remain in ignored `.lighthouseci/` and `test-results/quality/`. CI retains
only profile-specific LHR JSON/HTML, assertion results and policy summaries for
14 days. Temporary public storage is disabled; source copies, server logs, `.env`,
provider configuration and authenticated storage state are not uploaded. Artifact
visibility follows repository access, not a public external report URL.

Before a production release, record manual accessibility evidence for keyboard
navigation and visible focus, mobile-menu open/Escape/focus return, form error
announcements, headings/landmarks with a screen reader, 200%/400% zoom and reflow,
contrast in normal/high-contrast modes and reduced-motion behavior. Cover public
and representative authenticated routes, and record browser/assistive technology,
date, tester, findings and remediation. No such manual pass is implied by CI.

Local CF-092 verification exercises policy/report/ownership behavior and the
actual-command negative proof. Full application scores and manual accessibility
evidence remain pending: local PostgreSQL was unavailable on the fixture port and
the Lighthouse CLI is supplied by the hosted action rather than installed here.
Verify the first Linux CI run before claiming any performance/accessibility budget
is currently met. No application database migration is required by this change.

### Operations inventory and recovery evidence (CF-093)

Run `npm run ops:check` for the complete guarded cron/runtime inventory.
`npm run ops:template` creates a private pending-only template;
`npm run ops:readiness -- <ignored-private-evidence.json>` checks its completeness
against source identity and operating objectives. It does not authenticate to a
provider or establish hosted readiness. CI separately runs `npm run ops:drill`
on disposable local PostgreSQL, including a real cron cleanup and dump/restore.
See the [operations evidence and recovery guide](docs/OPERATIONS_RUNBOOK.md#release-scheduler-and-recovery-evidence-cf-093)
for opt-in guards, RPO/RTO, alert delivery, scheduler/secret inventories and limits.
Never upload operator records, database dumps or production credentials.

### Independent outage drill (CF-094)

Independent outage handling is checked with `npm run monitor:drill`; it starts
owned loopback fixtures and requires no app database or live notifications.
The separately enabled hosted monitor and static emergency-page rollout are
documented in [independent outage detection](docs/OPERATIONS_RUNBOOK.md#independent-outage-detection-and-emergency-communication-cf-094).
Local drill success does not establish hosted notification delivery.

### Critical browser gates (CF-087)

PR/push CI runs a disposable-PostgreSQL sign-in/role/tenant matrix and a separate production CSP browser fixture. Use the [critical browser guide](docs/DATABASE_TRANSACTIONS.md#critical-browser-gates-cf-087) for opt-in local commands, isolation controls, CF-001–023 coverage mapping and evidence limits. These gates use a separate config. They require installed Playwright Chromium and no live provider credentials.

### Test TypeScript gate (CF-086)

`npm run typecheck:tests` compiles all maintained test TypeScript: unit tests, mocks/setup, database/integration/performance suites, browser/E2E specs, fixture sources and Vitest/Playwright configurations. `tsconfig.tests.json` inherits strict application checking and real application import paths, adds Vitest and DOM matcher types, and includes the actual Electron bridge declaration. Its ES2022 target matches the supported test runtimes. It does not map imports to unit data substitutes, emit files or execute tests/fixtures. The application config continues to exclude tests; `typecheck:transactions` remains a narrower optional database-test check.

CI runs a passing test compiler baseline, then `node scripts/check-test-typecheck.mjs` before unit execution. The probe temporarily creates one uniquely named non-test-suffix file under `tests/unit` with a string assigned to a number. The same compiler config must exit 2 with exactly that file's TS2322 assignment diagnostic; unrelated compiler/import errors, exclusion of the probe or a successful compilation fail the probe. Its `finally` removes only the owned file. Run it after a passing baseline and avoid concurrent test compiler runs while the temporary negative fixture exists.

The test inventory regression checks that every maintained TypeScript test source and current runner config is selected. Typechecking does not run Playwright, PostgreSQL, provider calls or the app build. Runtime tests, real-database checks and deployment evidence remain separate requirements. CI now executes the unit suite through the [CF-089 coverage gate](docs/DATABASE_TRANSACTIONS.md#coverage-budgets-and-failure-path-matrix-cf-089); `npm test` remains available without instrumentation. Critical per-file budgets are enforced, while changed modules outside that scope are reported explicitly as coverage debt. The guide records the failure-path matrix, report artifacts and negative coverage probe.

Local CF-086 verification on 2026-12-07 passed the clean test compiler, the exact test-only TS2322 negative probe, application/desktop typechecks and focused lint. The existing 137-file unit suite passed all 3,722 cases, and the two new compiler inventory/CI cases passed in a focused run with the eight publication cases. The probe left no temporary test source. No hosted workflow was dispatched; verify its first run after publication.

Husky also runs `lint-staged` on `git commit` (Prettier + ESLint --fix on
staged files), and `commit-msg` validates the commit message format.

`node scripts/check-test-mutations.mjs` runs a passing production baseline and three in-memory mutation probes in CI. Each probe must fail a named behavioral assertion; config/import errors or missing reports do not count. See [production behavior tests](docs/DATABASE_TRANSACTIONS.md#production-behavior-tests-cf-085) for the covered boundaries and limitations.

## Reproducible auth tooling (CF-095)

Use the validated **Node.js 24.17.0/npm 11.13.0** toolchain and `npm ci` for the current lockfile. The runner requires stable Node.js 22.12 or newer, but that minimum does not guarantee an older bundled npm can resolve the current overrides. The runtime `better-auth` and
development CLI `auth` are pinned to **1.7.25** in both package files. The retired
`@better-auth/cli` and unversioned `npx` downloads are not used. See the
[upstream CLI documentation](https://better-auth.com/docs/concepts/cli) and
[CLI package transition](https://better-auth.com/blog/1-5).

```sh
npm run auth:generate
npm run auth:check
```

Generation writes a candidate to ignored `test-results/auth/schema.ts`; it never
overwrites `db/auth-schema.ts` or creates/applies a migration. The check executes
the installed CLI twice in a fresh directory and requires both results to match
`scripts/auth/expected-schema.txt`, allowing only line-ending/outer-whitespace
differences. CI runs it after a clean `npm ci`; a changed or nondeterministic
schema fails the job. Schema modes clear old candidates/reports before admission and publish new files only after all required checks pass. A successful `auth:check` also writes ignored `test-results/auth/check-report.json` with version, normalized schema/baseline hashes and source context. GitHub runs require clean source matching the workflow SHA and valid run metadata; manual snapshots are explicitly labeled and may have unknown source context. This metadata is review evidence, not a cryptographic attestation. The runner rejects mismatched manifest, lockfile, installed
runtime/core/CLI versions and unsupported Node versions before invoking tooling.
No target/config overrides or CLI arguments are accepted.

The schema-only config uses shared runtime user/SSO declarations and the installed
two-factor/email-OTP plugins. It does not import application services. A unit test
compares its complete table/field schema with the actual runtime configuration,
including the schema-free desktop plugin, and checks maintained column mappings.
The child process receives a small system-variable allowlist, disabled telemetry
and no app/provider credentials, preload options or proxy settings. Its working
directory contains no `.env` file. This is service isolation, not an OS network
sandbox; the generation command needs no database or network access.

`npm run auth:secret` invokes the same pinned local CLI in isolation. It prints a
new secret only to stdout and does not update `.env` or store an artifact. Run it
privately; do not paste its output into logs, issues or commits. It does not rotate
the deployed secret or invalidate existing sessions automatically.

For an intentional upgrade:

1. Select a reviewed release and install matching exact runtime/CLI versions:
   `npm install --save-exact better-auth@<version>` and
   `npm install --save-dev --save-exact auth@<version>`. Review the lockfile and
   transitive changes together; use the dependency security procedure.
2. Run `npm ci`, then `npm run auth:generate`. Compare the candidate with both the
   reviewed baseline and maintained `db/auth-schema.ts`. Never copy it wholesale.
   The current expected differences include application-only `lastLoginAt`,
   `deletionScheduledAt` and `deletedAt`, the `twoFactorTable` export name, stricter
   `verified`/`failedVerificationCount` nullability, and generated two-factor
   indexes/relationship names. Those are review decisions, not permission to
   remove existing fields or silently add indexes.
3. Merge only required compatible changes into the maintained schema. If storage
   changes are needed, generate/review a Drizzle migration and test upgrade/data
   compatibility. Apply it deliberately with `npm run db:migrate` for the intended
   database. `db:setup` now only applies existing migrations.
4. Update shared schema declarations and the offline config when plugins change.
   After reviewing the full candidate diff, explicitly update
   `scripts/auth/expected-schema.txt`. The checker never updates its own baseline.
   Update the reviewed version assertion in the auth generation test.
5. Run `auth:check`, the auth generation/schema/SSO/sign-in regression suites,
   typechecks, lint, dependency audit and production build checks. Verify the clean
   CI job and relevant sign-in flows before release. A stable generated baseline
   does not prove that a deployed database has applied its migrations.

### Hosted verification accepted (2026-12-11)

The separate `.github/workflows/auth-toolchain.yml` performs a frozen `npm ci --ignore-scripts --no-audit --no-fund` followed by the real pinned `auth:check`, using Node 24.17.0/npm 11.13.0. It runs for relevant main/PR changes, manual dispatch and scoped CI-verification branches, with read-only contents permissions and no application secrets. It retains only the nonsecret successful check report. The original main-CI auth check and blocking dependency-security gate remain in place; this independent reproducibility check does not waive the still-blocked dependency audit. The install's `--no-audit` flag avoids a second implicit audit during this reproduction; CF-090's explicit blocking all-dependency audit remains the security authority. Lifecycle scripts are intentionally disabled, so this does not certify Electron/native postinstall behavior.

[Linux run 48776743055](https://github.com/kapoor08/ClientFlow/actions/runs/48776743055) passed for commit `83796f0e32e706e05423ed30a8d573d795f763bd`, attempt 1. Its downloaded report confirms two generations matching normalized schema SHA-256 `3a0b06d5024430a32a72a4b66af6b7d4e0d2d5ac06e5debc5e54e3b0ad2a3696`, pinned auth 1.7.25 and clean checkout/source/run identity. Private metadata and the downloaded report are retained under `test-results/cf095/`. The validation branch `codex/cf-095-auth-verification-20261211114432660` is a minimal snapshot of nine byte-matched auth/toolchain inputs plus three bootstrap metadata files, with Git-triggered Vercel deployment disabled. **Do not merge it into the application.** Publish the reviewed full application changes through the normal source process.

All 70 focused tests, complete test typechecking, changed-file lint, 35 action references and actual local CLI generation passed. The subprocess fixture tests runner rejection/publication behavior with a controlled CLI; the hosted job separately proves the actual installed CLI. No dependency files, auth schema/baseline or migration were changed. Production provider/sign-in, deployed migration/secret state, native installation and a full hosted application build remain separate verification responsibilities.

## 5. PR process

The [CF-097 client transport pilot](docs/SYSTEM_ARCHITECTURE.md#client-transport-pilot-cf-097-2026-12-08)
defines the actual layer boundaries and scoped import gate. Shared DTO contracts
remain neutral; database/service records stay server-side. Extend that pattern
with page/action/HTTP parity and permission regressions instead of copying
service return types into browser components. Run `npm run lint` and the client
transport/import-boundary suites when changing this pilot.

- One PR = one logical change. No drive-by refactors.
- Title in Conventional-Commit form (the squash commit reuses it).
- Fill the template - "what changed", "why", and the test plan.
- Mark the relevant Type-of-change checkbox in the template.
- Touch DB schema → ran `npm run db:generate -- --name <semantic>` and
  committed both the schema and the migration. See `drizzle/README.md`.
- Touch billing / auth / multi-tenant → say so in the PR body, and add a
  manual-test note for the affected flow.
- Touch public-API surface → bump or add to `app/api/v1/openapi/route.ts`.

## 6. Architectural rules

`/.claude/CLAUDE.md` has the longer version. The TL;DR:

- **Server Components by default.** `"use client"` only when you need
  state, handlers, or browser APIs.
- **Pages are thin.** A page should fetch + compose; UI lives in
  `components/`.
- **Multi-tenant boundary is sacred.** Every org-scoped query filters by
  `organizationId`. Detail fetchers also call `assertSameTenant` as a
  defence-in-depth check (`server/auth/tenant-guard.ts`).
- **Review migrations deliberately.** Inspect generated SQL and data/constraint
  compatibility; use `npm run db:migrate` for the intended database. Follow the
  [operations runbook](docs/OPERATIONS_RUNBOOK.md), not an old deployment draft.
- **No emojis in code or commits.**

## 7. Reporting bugs

Open a GitHub issue with:

- A short repro (one paragraph or a code snippet).
- What you expected vs. what happened.
- Browser / Node / OS if relevant.
- The `x-request-id` response header, which correlates the request with application logs.

## 8. Security disclosures

**Do not file public issues for security findings.** Email the maintainer
(see `package.json` author field) with the vulnerability and a repro.

---

Last updated when shipping the production-readiness P2 stretch.
