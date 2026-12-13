# Browser authentication state protection (CF-080)

CF-088 replaces the shared `tests/e2e/.auth-state.json` with a unique ignored state file inside each disposable runner project. Setup and the authenticated project derive the same path from that owned project; neither reads or reuses the legacy state file. Existing legacy files still contain reusable credentials and remain covered by the CF-080 ignore/history audit. The original ignore entry pointed at `/.claudetests/e2e/.auth-state.json`, which did not protect the old output path.

## Isolated E2E setup (CF-088)

`npm run test:e2e` and `npm run test:e2e:ui` now invoke the disposable runner. They require explicit opt-in and PostgreSQL 17 on loopback with the test-only role/password `cf083` / `cf083-test-only` and database-creation privileges. The runner reuses CF-087 provisioning: a random owned database receives the original migrations through `npm run db:migrate`, synthetic verified users and active subscriptions are seeded, and a separate app source copy starts with synthetic environment values. No registration, onboarding click-through, production account credentials or live application database are used.

```powershell
npx playwright install --with-deps chromium
$env:CLIENTFLOW_E2E_TESTS='1'
$env:CLIENTFLOW_E2E_DB_PORT='5432'
npm run test:e2e -- --project=authenticated --grep=CF-088
# Run the broader existing suite when needed:
npm run test:e2e
```

`PLAYWRIGHT_BASE_URL` values other than the runner's fixed loopback origin and all nonempty `TEST_USER_EMAIL`/`TEST_USER_PASSWORD` overrides are rejected before provisioning. Direct config execution requires the owned project directory, random identity and matching local marker. The config has no automatic web server or existing-server reuse. Before filling credentials or making an authentication request, setup verifies that the responding server has the same random identity. CLI forwarding permits only `--project=public|authenticated`, `--grep=pattern`, `--list` and `--ui`; config/setup/output overrides are rejected.

Setup signs in through the real form and waits for the sign-in response, exact `/clients` URL and visible seeded client. It then verifies the workspace meta identifier, actual current user and owner/manage capability from `/api/team`, client-create UI permission and the own-client/foreign-client boundary through authenticated `/api/clients`. Those endpoints also enforce the active subscription and organization policies. `/plans`, onboarding, auth redirects, foreign users/workspaces, incomplete permissions and failed sign-in cannot produce state. There are no fixed sleeps or registration/onboarding fallbacks in setup.

State is written only after every readiness check succeeds, into `test-results/<owned-project>/e2e-auth-state.json`, with exclusive creation and mode `0600` where supported. Setup first removes stale state from that owned path and closes the browser in `finally`. Failed setup leaves no state. Successful setup provides a teardown callback; the owning runner also removes the state unconditionally before optional debug retention and drops its database. Traces, screenshots, video and HTML reporting are disabled for this suite. An interrupted process can leave ignored transient files or a disposable database; inspect and clean only the identified owned resources. Mode bits do not replace platform file permissions or the existing Git/history audit.

The focused setup smoke exercises real PostgreSQL, browser sign-in, creation/consumption of the ephemeral state and the intended workspace. The main CI browser job runs it after the CF-087 critical matrix using a separately provisioned database/app. Existing broader feature/accessibility specs have separate coverage and selector/runtime limitations; passing this smoke does not certify the entire legacy suite.

Local CF-088 verification completed on 2026-12-08. The real browser setup and authenticated-state smoke passed against disposable PostgreSQL 17.5 after the original 55 migrations. State was confirmed absent after teardown while its debug source directory remained. All 39 focused regression/publication tests passed, including target/CLI guards, partial-workspace rejection, mismatched-server and failed-sign-in cleanup, and loading the actual config through the real Playwright CLI without browser/database access. That regression catches a CommonJS/ES-module loader incompatibility discovered during implementation. The focused run used a 30-second timeout for existing native Git audit cases on the local drive; assertions were unchanged. Application/desktop and test typechecks, focused lint and documentation checks also passed. Local browser evidence used cached Chromium build 1234 through `PLAYWRIGHT_CHROMIUM_EXECUTABLE`; CI installs its locked matching browser. No hosted workflow, full broader legacy suite, production migration or deployment was run.

## Ignore rules (CF-080)

The corrected `.gitignore` covers `tests/e2e/.auth-state*.json`, the dedicated `tests/e2e/.auth/` and `playwright/.auth/` directories, and the existing `test-results`/`playwright-report` output directories. The legacy typo remains ignored defensively. Test source/config files remain eligible for version control. Verify the historical state path without opening it:

```sh
git check-ignore tests/e2e/.auth-state.json
node scripts/audit-browser-auth-state.mjs
npm test -- tests/unit/browser-auth-state.test.ts
```

Ignore rules do not remove already tracked content and can be bypassed by `git add --force`. The audit and CI guard address those cases. CI checks out full history (`fetch-depth: 0`) and runs the audit before unit tests/build; a shallow checkout is rejected rather than misrepresented as full history.

## Counts-only audit scope

The audit writes **counts only** to stdout and ignored `test-results/browser-auth-state-audit.json`. It never returns paths, object IDs, credential values, snippets or Git blob contents. Git failures produce a fixed failure message. It reads the real repository without modifying its index, commits, refs, sessions or authentication files.

| Scope                          | Check                                                                                                                                                                                                                                          |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ignore configuration           | The exact canonical Playwright state path must be ignored.                                                                                                                                                                                     |
| Current index/tracked paths    | Reject recognized state/output paths even if force-added. Read bounded tracked working-tree JSON files to catch state saved under a neutral name.                                                                                              |
| Reachable local Git history    | Inventory known state/artifact paths across available refs and inspect all reachable blobs up to 8 MiB each for serialized browser-state/header structures. A file removed from HEAD or renamed can still be detected by historical content.   |
| Local browser/test directories | Inspect bounded JSON/JSONL/trace/network/text/log files under `tests/e2e`, the standard auth directories, legacy state directory and report/output directories. Count detected state and whether Git ignores its path. Do not follow symlinks. |
| Opaque files/archives          | Inventory separately; **do not claim their contents were inspected**. Screenshots, HTML, markdown/source files and ZIP/other archive contents require separate private review when relevant.                                                   |

Detection recognizes serialized cookie/origin storage-state structures and bounded nested cookie/authorization header records, including JSONL trace events. Empty state alone is not a credential finding; a tracked state filename still violates the path policy. Findings are signals requiring review, not proof that a token is genuine, active or usable. Arbitrary source-code strings, encrypted/custom formats and all possible secret encodings are not covered by this structural check. Nested inspection is bounded to five levels and 10,000 child values per object; per-blob/file size limits and opaque/archive counts remain visible in the report.

The command fails for a missing canonical ignore rule, shallow history, tracked sensitive paths, tracked/historical state findings, unignored local state or oversized historical blobs requiring review. Ignored local state is expected after a test run and is not by itself evidence of a committed leak. Local archives/opaque/oversized files are counted for review, not silently declared clean. Reachability means **available local refs**; the audit does not fetch missing/deleted remote refs, inspect unreachable/dangling objects, hosting-provider caches or download remote CI artifacts. It is not a universal secret scanner or proof that every binary/image contains no private information.

## Evidence from this workspace

On 2026-12-07 the real repository audit passed with:

- Canonical ignore rule active; history was not shallow.
- 4,367 reachable objects and **2,617 scanned blobs**, with zero oversized history blobs.
- **Zero tracked/historical sensitive paths, tracked working-tree browser-state files and detected historical browser-state/header blobs.** No leaked committed cookie was established by this scan.
- Six local structured files inspected, with zero detected local state or unignored state files.
- Thirteen opaque local files inventoried (including test sources/HTML/markdown/image content); none of their contents are certified by this scan. Zero local archives required separate review.

The regression suite includes 16 tests for positive/negative ignore rules, storage/header detection and canonical setup/config paths. Two isolated temporary Git repositories with synthetic cookies prove that historical state removed from HEAD and force-added state are detected without printing the sentinel credential. They never commit to or rewrite the application repository. Fixture cleanup checks resolved owned temporary paths first. Changed-source/test ESLint, formatting and whitespace checks passed. No live login, Playwright account creation, provider request, session revocation, credential output, history rewrite or database migration was performed.

## Handling future findings and artifacts

Keep the raw state and reports private. Do not paste cookies, trace headers, storage state or private screenshots into chat/issues/logs. Review the counts and locate affected files through a restricted local investigation. If an actual reusable session/credential was committed or uploaded, revoke/expire the affected session/credential through the authorized identity/provider path; deleting a working-tree file or adding an ignore rule does not revoke it or remove historical copies. Coordinate any shared-history remediation with repository owners rather than automatically rewriting branches.

Existing test traces/screenshots can expose session headers, form contents or personal data independently of the state JSON. Do not add broad report/archive upload steps without reviewing their contents, access and retention. This repository's current CI workflow does not upload browser reports; desktop artifact workflows upload their declared installer/report files separately. Remote CI/release artifacts and historical hosted copies were not inspected by this local audit. Re-run this audit after E2E runs, and perform a separate restricted archive/image review before sharing those files.

No schema change or migration is required.
