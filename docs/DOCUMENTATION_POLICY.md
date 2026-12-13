# Published documentation policy (CF-081)

The old blanket `/docs` ignore excluded all architecture/runbook material from a fresh clone. `published-docs.json` now explicitly selects maintained guides, a dated historical review and sanitized benchmark evidence. `.gitignore` opens only these paths; drafts, older scorecards/proposals, raw exports and unexpected new files remain ignored by default.

Start at the [documentation index](README.md), [current architecture](SYSTEM_ARCHITECTURE.md), [operations runbook](OPERATIONS_RUNBOOK.md) and [issue register](../CLIENTFLOW_PRODUCTION_ISSUES.md). The retained November review is historical context, not the current deployment authority. Implementation-guide test/evidence dates do not certify current live-provider behavior. CF-078 actual macOS image/architecture verification passed on 2026-12-11; CF-079 signed-release, lifecycle and public promotion evidence remain pending.

When publishing or changing a guide:

1. Review the content for actual credentials, production identities, private incident data and unsupported readiness/compliance claims. Keep raw provider output, browser state, screenshots, traces and customer data out of public documentation.
2. Update the explicit manifest and corresponding ignore exceptions. Add a discoverable index entry. Do not negate all of `/docs` or use a broad Markdown wildcard that silently publishes drafts.
3. Keep links valid within the published selection; an ignored local file is not an available GitHub document. Use the current migration command and distinguish observed behavior, dated evidence, plans and unperformed checks.
4. Run `node scripts/check-published-docs.mjs`. It checks paths, ignore visibility, local document links, common credential patterns and unexpected tracked docs. CF-096 checks repository-local destinations throughout selected Markdown and recursively linked supporting Markdown/JSON: inline/image links, reference definitions, quoted HTML href/src and Markdown heading fragments. Paths resolve relative to each source document. Root security guidance and the changelog are explicit publication selections. Fine-grained GitHub token patterns are included in the credential heuristics. Fenced examples and external URLs are excluded; external availability is not tested. Its heuristic credential checks are not a full secret/PII audit.
5. Stage the intended docs deliberately, review `git diff --cached`, and commit them with the relevant implementation/visibility changes. Run `node scripts/check-published-docs.mjs --staged` to verify that selected/supporting files are in the Git index and their working-tree content matches it. Unstaged publication changes fail this check; eligibility alone is not tracking, and working-tree validation does not approve different index content.
6. Re-run the clean-clone rehearsal test: `npm test -- tests/unit/published-docs.test.ts`. Its temporary Git repository commits/clones the proposed documentation snapshot and every recursively discovered supporting link target, including `.env.example` and `vercel.json`, to prove the selected guides and local links survive cloning while drafts remain absent. It does not copy the actual `.env`, commit/push the application repository, or certify that uncommitted code/provider changes are deployed.

The manifest/ignore/link guard runs in CI. GitHub publication still requires committing and pushing the reviewed change; a staged or local file is not already published remotely. Keep administrative branch/environment protection checks separate from source-file assertions.

The default documentation check prints counts and paths for link/visibility failures, never credential values or document snippets. Review any flagged content privately before staging. A successful scan means no supported heuristic matched, not that arbitrary secret formats cannot exist.

## Superseded local material (CF-096)

The following ignored files are archived **in place**, with an explicit
superseded/private banner added on 2026-12-08. Original text and its original
dates remain below that banner for historical comparison; file locations are
retained so old private cross-references are not broken. They are not selected
for GitHub publication and are not current setup, architecture or release
instructions. Their aggregate percentages and comprehensive-audit assurances are
withdrawn as current release evidence.

- `architecture.md`, `deployment.md`
- `production-readiness-report.md`, `production-readiness-report-v2.md`,
  `production-readiness-report-v3.md`
- `production-readiness-roadmap-to-100.md`, `production-readiness-audit-scope.md`
- `final-ship-audit.md`, `latest-application-audit.md`, `launch-readiness-audit.md`,
  `ship-readiness-audit.md`, `refactoring-audit.md`, `ui-ux-audit.md`

The published November review has its own historical banner and remains only a
dated starting point. Use [current architecture](SYSTEM_ARCHITECTURE.md), the
[feature/evidence matrix](PRODUCTION_EVIDENCE.md), maintained topic guides and
the issue register. Record dated command/environment evidence and explicit
failures/skips instead of an overall readiness percentage. Passing a targeted
suite is not a comprehensive security, provider or end-to-end audit.

Verification on 2026-12-07: all 61 selected documentation files and their root/visibility support were staged for review; `--staged` passed 220 local documentation links with zero heuristic credential findings, while 27 private drafts remained ignored. Eight tests passed, including the temporary commit/clean-clone rehearsal and rejection of an unselected force-added draft. Lint, selected-document formatting and whitespace checks passed. No application commit/push, migration, deployment or native desktop release completion was performed. The application repository's current HEAD does not gain uncommitted files until the reviewed changes are committed; the clone evidence is explicitly for the proposed snapshot.

## Current publication review (2026-12-13)

The selected root guides include README, contributing guidance, the issue register, dependency security and the changelog. Supporting `.env.example` and JSON content is included in the heuristic scan. Known credential findings stop link traversal for the affected file, so a credential-shaped destination is not echoed as a broken-link value. Diagnostics remain counts and reviewed paths; this is not a comprehensive secret/PII audit.

The stronger parser now checks nested guide destinations and fragments relative to each source document. The clone rehearsal copies the validated supporting-file graph instead of collecting only one level of Markdown links. Synthetic corruption of an environment example or supporting guide, a missing non-README heading, an unstaged guide change, an ignored `.env` link and a force-added draft are rejected.

`--staged` now checks content parity as well as membership. The current application index contains publication-file differences and must be reconciled through normal reviewed staging before commit/push; a passing working-tree scan does not approve that different index. No index mutation or remote publication was performed by this follow-through. The temporary commit/clone remains an isolated rehearsal of the proposed snapshot.
