# Dependency security maintenance

December 23, 2026 CI repair: the dependency audit blocked `domutils` 4.0.2
under six advisories, including the high-severity
[document traversal](https://github.com/advisories/GHSA-42h4-gpjh-8xhf) and
[feed parsing](https://github.com/advisories/GHSA-67qx-9g9r-35qr) findings.
The push and PR verify jobs stopped at their dependency-policy prerequisite;
their typecheck, lint, unit-test and build stages did not execute.

The lockfile now resolves `domutils` 4.1.2 within `htmlparser2`'s existing
`^4.0.2` range, with its required `dom-serializer` 3.2.0 and nested `entities`
9.0.0. Direct dependency specifications and security policy are unchanged.
The fresh full-lockfile audit reports zero affected packages, zero blockers and
zero exceptions at verification time. This dated result cannot guarantee that
future registry advisories or hosted checks will pass; rerun the maintained audit
and CI gates for the proposed revision.

December 17, 2026 CI repair: the development PR's browser, database and public
quality jobs failed during `npm ci`, before executing their tests. An isolated
npm 10.9.4 reproduction rejected the lockfile with missing esbuild 0.27.7 entries.
Every clean-install workflow now uses Node 24.17.0 and npm 11.13.0, matching the
previously pinned audit/main jobs; package.json records that npm version.

The same-day audit initially blocked vulnerable tar and untriaged semver. Scoped
overrides resolve tar 7 consumers to tar 8.1.9 and semver 7 consumers to 7.8.6.
node-gyp is upgraded to 13.2.0, which supports tar 8's new input-stream API;
overriding tar alone would break the older node-gyp header downloader.
The updated lockfile's audit reports ten moderate affected packages, no high or
critical findings, zero policy blockers and zero exceptions. Those moderate
findings remain subject to their existing remediation deadlines. The tar upgrade
crosses a major version and requires archive create/extract compatibility checks;
native desktop release verification remains separate. No security threshold or
exception was changed to obtain a pass.

CI now runs on pushes to every branch and PRs targeting every branch. This makes
the same gates available everywhere; it does not guarantee that untested branches
or future dependency audits pass. Hosted reruns are still needed to confirm the
complete Linux/PostgreSQL/browser matrix.

Local repair verification used a clean isolated NTFS install with npm 11.13.0
(`npm ci --ignore-scripts --no-audit --no-fund`), followed by the compatible
node-gyp update in that copy. All 66 targeted security/workflow,
publication and README-link tests passed, as did lint, the action-pin proof,
runtime inventory and documentation inventory. The patched tar module passed
CommonJS imports, archive creation and file extraction;
app-builder-lib resolved semver 7.8.6. A local HTTP fixture exercised Electron's
actual node-gyp factory, header download, checksum verification and extraction
with node-gyp 13.2.0 and tar 8.1.9. Type checks passed in the complete updated copy.
Lifecycle scripts and native packaging were not part of that clean-install check.

The November 19, 2026 audit reported zero vulnerabilities at that time, using
Node.js 24.17.0 and npm 11.13.0. This is historical evidence. The December 11 follow-through audit
again found **one high and ten moderate affected packages**; the blocking gate
rejects the high finding. See [current triage](#cf-090-audit-triage).

Use `npm ci` to reproduce the reviewed dependency tree in `package-lock.json`.
Run `npm audit` for all dependencies and `npm audit --omit=dev` for the production
tree. Keep audit enabled; reducing the audit severity threshold does not fix a
vulnerability.

Do not apply `npm audit fix --force` without reviewing its proposed versions.
For this tree, npm proposed downgrading Drizzle Kit, Vitest, and Inngest to resolve
transitive findings. Those changes can remove APIs the application uses.

After dependency updates, run:

```sh
npm run typecheck
npm test
npm run lint
npm run build
npm run db:check
```

The database check validates local migration metadata; it does not apply migrations.
Desktop releases also require packaging and sign-in smoke tests on their target
operating systems.

This workspace's E: drive is FAT32. Production build verification was blocked
by filesystem errors: Turbopack could not create a required junction, and
Webpack encountered `EISDIR` while resolving the project directory with
`readlink`. Complete production build verification from an NTFS workspace or
Linux CI. Neither compiler completed a production build on this drive.

CF-098 superseding local build evidence (2026-12-08): an isolated NTFS source
snapshot installed all 1,600 packages using the unchanged v3 lockfile with
`npm ci --ignore-scripts --no-audit --no-fund`. Node 24.17.0/npm 12.2.3 and
Next 16.4.6 completed `next build --webpack`, including TypeScript and page
generation, after selecting the existing Webpack configuration explicitly and
making the database-backed status sitemap dynamic. The source FAT32 drive was
not reinstalled. This does not establish a clean security audit, hosted CI,
native Electron installation or a successful build on FAT32. Middleware/Edge
compatibility and Windows Webpack cache warnings remain visible.

`npm run dev` explicitly uses Webpack to avoid Turbopack's junction requirement.
On Windows filesystems that return `EISDIR` for directory-link checks, development
also uses an in-memory Webpack cache and disables symlink resolution. These
filesystem compatibility settings apply only to development.

`npm run dev:turbo` remains available for a workspace on NTFS or another
junction-capable filesystem. Testing after removal of the error-tracking SDK
confirmed that Turbopack still fails on this FAT32 drive when compiling the
invoice PDF endpoint's external `@react-pdf/renderer` package.

Better Auth 1.7's two-factor plugin also requires `failedVerificationCount` and
`lockedUntil`. Migration `0031_add_two_factor_account_lockout` adds the matching
columns, with a zero failure count and no lockout for existing accounts. Apply
migrations before using the updated authentication code. The installed plugin's
schema is checked against the Drizzle table in `auth-schema-compatibility.test.ts`.

The runtime and supported `auth` CLI are now pinned together at 1.7.25.
Schema generation is isolated from application credentials and writes a review
candidate instead of replacing maintained tables. Follow the
[CF-095 upgrade procedure](CONTRIBUTING.md#reproducible-auth-tooling-cf-095)
and review both package files, the generated baseline and any required migration.

## Advisory database lag

The Picomatch advisory [GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf)
was withdrawn on November 18, 2026. The npm audit endpoint initially continued to
report it, including findings inherited by tooling that uses Picomatch. The
registry incorporated the withdrawal during this review. Do not downgrade
working tools or disable audit to hide a stale advisory; check its upstream
status and rerun the audit after the registry updates.

## Scoped dependency overrides

- The auto-instrumentation bundle stays on the patched OpenTelemetry 2 release
  line (`0.80.x`). Newer bundles use OpenTelemetry 3, while Inngest's current
  integration requires the version 2 tracing API.
- `@esbuild-kit/core-utils` uses a patched esbuild release while preserving
  Drizzle Kit's current CLI and migration format. Validate it with
  `npm run db:check`; do not downgrade Drizzle Kit to the old version suggested by audit.
- Inngest uses the root Zod release. Its SDK imports `zod/v3`, which Zod 4 still
  exports. `tests/unit/inngest-compatibility.test.ts` exercises event submission
  and response parsing without contacting Inngest.
- Vulnerable Minimatch 7–10 consumers use the patched Minimatch 11 API. Older
  Minimatch 3 and 5 consumers retain their existing compatible versions.
- Brace Expansion 1 consumers use the patched `1.1.22` release.
- Google's metadata tooling uses patched Glob 14.0.6 through a scoped `gaxios`
  override. Older Glob 7 consumers retain their existing compatible versions.

On Windows environments where Vitest fork workers time out before starting,
run the same suite with `npm test -- --pool=threads --maxWorkers=2`.

Remove an override when the parent package supports a patched release directly,
then regenerate the lockfile and rerun the checks above.

## Application error reporting

Application errors and cron failures use structured JSON logs with request IDs.
The global error boundary retains its fallback UI and logs errors to the console.

## Blocking dependency policy (CF-090)

Run these checks from the repository root:

```sh
npm run security:actions
npm run security:prove
npm run security:audit
```

The dedicated `dependency-security.yml` workflow runs through main PR/push CI,
daily at 07:00 UTC, and on manual dispatch. It installs the locked tools with
`npm ci --ignore-scripts`, checks immutable action references, proves rejection
behavior, and performs a fresh all-dependency npm audit against the public npm
registry. Dev, optional and peer dependencies are included; `--package-lock-only`
audits the locked graph. No dependency repair or lifecycle scripts run in this job.
The old ignored audit command has been removed. Security failures have no
`continue-on-error` or shell success fallback.

| Severity   | Remediation deadline from first observation | Gate behavior                                 |
| ---------- | ------------------------------------------- | --------------------------------------------- |
| Critical   | 3 days                                      | Blocks immediately; no exceptions             |
| High       | 7 days                                      | Blocks immediately unless explicitly excepted |
| Moderate   | 30 days                                     | Untriaged or overdue findings block           |
| Low / info | 90 days                                     | Untriaged or overdue findings block           |

`security/dependency-triage.json` records the first observation, responsible role
and tracking reference. Triage does not waive high findings or restart deadlines
on subsequent runs. Dates and deadlines use UTC midnight. Maintainers must retain
the original observation date when updating entries and review proposed changes.
All inherited package records are tracked, even when they share a root advisory.

`security/dependency-exceptions.json` starts empty. An exception requires a
package, responsible owner, reason, mitigation, review reference, approval date,
expiry, exact lockfile SHA-256 and finding fingerprint. Generate the fingerprint
from the policy report; it covers severity, advisory IDs, affected range and
installed node paths. A dependency change invalidates the lockfile binding; a
changed finding invalidates its fingerprint. Maximum duration is seven days;
expired, duplicate, missing-scope and critical exceptions fail closed. Untriaged
findings remain blocked even if an exception is supplied. Approval is a reviewed
Git change backed by its review reference; these fields do not authenticate a
reviewer or replace repository protection settings. No risk exception was approved
or created during CF-090.

The runner clears previous artifacts, rejects a lockfile changed during audit,
and distinguishes policy failure from an unavailable/invalid audit. The checker
accepts only complete npm audit v2 reports with consistent counts/exit status,
resolvable GitHub advisory identities and current lockfile evidence. Captures
older than 24 hours or more than five minutes ahead of the evaluation clock fail.
Exit codes are **0: policy passed, 1: findings blocked, 2: result unavailable**.
Network errors cannot produce a clean result. CLI output contains counts and
fixed failure messages; npm stderr and environment configuration are not echoed.
Reports live under ignored `test-results/dependency-security/`; CI uploads only
that directory for 14 days. Reports contain public audit metadata, advisory IDs,
package-relative paths and triage status. Do not upload `.env` or npm configuration.

The negative proof invokes the actual checker as a subprocess: a complete clean
fixture must return 0, a known synthetic high finding must return 1 with a severity
block, and a registry-error fixture must return 2. It also proves a mutable action
reference is rejected. Synthetic reports use an owned temporary directory and
never replace live audit artifacts. Fixture-specific triage and empty exceptions
are passed explicitly to the checker, so a future reviewed real exception does
not invalidate the clean proof fixture. `security:audit` always uses the real
repository registers and does not forward CLI overrides.

## CF-090 audit triage

### Current follow-through (2026-12-11)

The actual `npm run security:audit` command returned **1** with 11 affected package records: one high, ten moderate, zero critical, one blocked and zero exceptions. The existing December 8 first-observation dates and December 15/January 7 remediation deadlines are retained. The report describes the unchanged locked graph; it is not a clean audit. Private audit and remediation evidence is retained under `test-results/cf090/` and `test-results/dependency-security/`.

Read-only GitHub inspection identified an active main-branch ruleset requiring only `Typecheck · Lint · Test · Build`. It did not require the separate dependency-security check. The classic branch-protection endpoint returned HTTP 403; ruleset inspection returned HTTP 200. The security workflow was absent from registered workflow inventory. These are observed settings, not a claim that every possible administrator bypass was audited. No GitHub settings were changed.

The existing required verify job now declares a dependency on `dependency-security`, runs with `always()`, and executes a first-step guard that accepts only an explicit `success` result. Failed, canceled, skipped or missing security results cause that same required check to fail before checkout/install/build. A dependency alone is insufficient because [GitHub may accept a skipped required job](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks). This source fix needs reviewed publication and a hosted failing/passing run before hosted enforcement is claimed. The audit and required verify jobs also pin Node 24.17.0/npm 11.13.0 before their locked installs, avoiding the older npm resolver failure observed during CF-078.

A scoped `@electron/rebuild@4.2.1 -> node-gyp@13.2.0` candidate was installed only in an owned temporary project. Its `tar@8.1.7` satisfies the advisory's patched version and node-gyp implements the new extraction API. The real Electron worker downloaded/extracted synthetic headers and checksum metadata from a loopback server, then aborted on Windows with `UV_HANDLE_CLOSING` (exit 3221226505). The installed node-gyp 12.4.0/tar 7.5.24 baseline passed the same header-install fixture and rejected a corrupted checksum. The candidate's root cause was not isolated; this is an observed compatibility failure, not proof that node-gyp alone is defective. No native compilation or candidate packaging acceptance was established. Node-gyp 13.1.0 still declares tar 7, so selecting that release does not supply the patched extraction API.

Accordingly no candidate override, package version/lockfile change, audit exception, advisory suppression or deadline reset was adopted. The user authorized compatible security updates; this candidate did not meet that condition. Remediation remains open until a compatible patched build chain is demonstrated, including the worker/header path and actual native package checks. CF-078's successful images remain evidence for their recorded original source/lock, not for this rejected candidate. No database migration is required.

### Historical December 8 triage

**December 8, 2026: policy implemented locally; current dependency audit blocked.**
The fresh public-registry audit reports 11 affected packages, one high and ten
moderate, with no critical findings. These counts are package records rather than
distinct advisory counts. The high `tar@7.5.24` finding is in the desktop build
chain `@electron/rebuild@4.2.1 -> node-gyp@12.4.0 -> tar`. Its remediation deadline
is December 15; it blocks now, rather than receiving a seven-day grace period.

The [tar advisory](https://github.com/advisories/GHSA-7c32-79xj-j3jp) requires
8.0.2 or later. However, [tar 8 removes Node.js stream interfaces](https://github.com/isaacs/node-tar/releases/tag/v8.0.0),
while the installed `node-gyp` uses `tar.extract()` as a pipeline stream.
A direct major override would break that build path. A compatible upstream
build-tool update or a deliberately tested integration change is needed. No
forced upgrade, builder downgrade or risk exception was applied.

The moderate records are `@electron/asar`, `@electron/universal`, `app-builder-lib`,
`dmg-builder`, `electron-builder`, `electron-builder-squirrel-windows`,
`electron-winstaller`, `glob`, `rimraf` and `temp`. They inherit the
[Glob advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) and are tracked
with a January 7, 2027 deadline. The responsible role for these entries is
`repository-maintainer`. Remediation must preserve desktop packaging behavior;
repeat target-OS packaging checks after changing this chain.

Local verification passed 54 focused tests across four files, application/desktop
and test typechecks, changed-tooling ESLint, formatting, documentation inventory/link
checks and the subprocess proof. The actual `security:audit` command returned 1
with one blocked package and zero exceptions. This proves policy enforcement,
not a vulnerability-free release. Hosted workflow execution, branch protection
and desktop packaging remediation are not claimed.

## Immutable GitHub Actions

All 26 current action/reusable-workflow references across six workflows pass
the pin checker. External actions use these upstream tag resolutions, verified
on December 8, 2026; local reusable workflows stay in the reviewed checkout:

| Action                      | Reviewed version | Full commit SHA                            |
| --------------------------- | ---------------- | ------------------------------------------ |
| actions/checkout            | v4               | `11d5960a326750d5838078e36cf38b85af677262` |
| actions/setup-node          | v4               | `49933ea5288caeca8642d1e84afbd3f7d6820020` |
| actions/upload-artifact     | v4               | `ea165f8d65b6e75b540449e92b4886f43607fa02` |
| treosh/lighthouse-ci-action | v12              | `512cc908a55bfb0ad231facca52adf3d3a651df4` |

Same-line version comments support the existing weekly Dependabot
`github-actions` updates. Maintainers review pin changes and upstream release
notes; no auto-merge policy was added. The checker parses YAML, including flow
maps and anchors, and checks `uses` references in workflow and `.github/actions`
definitions. Local composite actions must live under `.github/actions/` so their
nested references are included in that scan; local reusable workflows must live
under `.github/workflows/`. Linked definitions and paths are rejected.
Remote actions require full 40-character SHAs and Docker action
references require SHA-256 digests. Pinning direct references is not a full audit
of code or dependencies executed inside an action.

The policy job and main CI request only `contents: read`. Repository administrators
must require the security check before merging and can separately enable GitHub's
full-SHA action policy. Those external settings were not changed or verified here.
The checker detects accidental pin regressions once it runs; it cannot prevent
an earlier workflow action from executing. See GitHub's
[secure-use guidance](https://docs.github.com/en/actions/reference/security/secure-use)
and [managed action updates](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/secure-your-dependencies/auto-update-actions).

CF-090 follow-through verification (2026-12-11): **45 focused policy tests passed**, including actual required-check guard commands for success/failure/canceled/skipped/missing outcomes. Complete test typechecking, changed-test ESLint and all 32 action references across seven definitions passed. The real checker subprocess proof passed clean=0, known high=1 and unavailable=2, and rejected a mutable action reference. Formatting and scoped whitespace checks passed. Source input and root package-file hashes matched their recorded evidence. The actual live dependency audit remains blocked; no new full application build, native compilation, hosted workflow or vulnerability-free release is claimed.

## CF-095 hosted auth-tooling evidence (2026-12-11)

The [hosted Linux clean-install auth job](https://github.com/kapoor08/ClientFlow/actions/runs/48776743055) passed with the unchanged dependency lock. Two generated schemas matched the reviewed baseline; the downloaded source/run-bound report was independently validated. This completes the CF-095 tooling reproduction follow-through and does not resolve CF-090's blocked high tar finding or certify a vulnerability-free release. See the [updated auth procedure](CONTRIBUTING.md#reproducible-auth-tooling-cf-095).
