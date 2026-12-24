<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Change and verification workflow

Read [the development handoff](CONTRIBUTING.md#development-handoff-for-people-and-agents)
before implementation. Use the existing workflows and runners as the check
definitions; do not invent a second, weaker interpretation of CI.

- Before editing, inspect Git status, preserve unrelated work, define the intended
  behavior and acceptance criteria, and map affected boundaries to checks. Include
  shared providers, layouts, fonts, motion and CSS in public-page performance scope.
- While editing, run focused regressions. At handoff, run the applicable complete
  gates against the final source. A targeted pass does not replace a failed full gate.
- Use owned disposable data and synthetic configuration. Ordinary coding and
  verification do not authorize production changes, provider messages, secret
  retrieval, workflow dispatch, staging, committing, pushing or deployment.
- Do not relax budgets, reduce routes/repetitions, skip failing assertions, add
  blanket mocks or rerun until lucky to obtain green checks. Diagnose the first
  failure and retain its evidence. Report blocked, skipped and failed work honestly.
- Record tested source identity, commands, results and limitations. New edits after
  verification invalidate affected evidence. Never claim hosted CI passed from
  local tests or a passing push job when the PR job failed.
- If the user authorizes multiple agents, assign bounded planner, implementer,
  verifier and reviewer responsibilities with explicit file ownership. One
  coordinator integrates changes and owns the final evidence. Keep performance
  measurements free from concurrent builds/tests. Agent roles are instructions,
  not an installed autonomous service or an additional approval authority.

GitHub required checks and normal review remain the merge boundary. Passing tests
does not by itself authorize production deployment or migration.
