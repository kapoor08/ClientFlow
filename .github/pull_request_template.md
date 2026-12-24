## Summary

<!-- One-paragraph description. What changed and why. -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / cleanup (no behaviour change)
- [ ] Documentation only
- [ ] Build / tooling

## Checklist

- [ ] Acceptance criteria and affected boundaries reviewed using the [development handoff](../CONTRIBUTING.md#development-handoff-for-people-and-agents)
- [ ] `npm run typecheck` passes
- [ ] `npm run lint` passes
- [ ] `npm test` passes
- [ ] If touching DB schema, ran `npm run db:generate` and committed the migration
- [ ] If touching auth / billing / multi-tenant code, manually re-tested the affected flow
- [ ] No secrets, API keys, or PII in the diff
- [ ] Applicable complete database/browser/CSP/public-quality/security/native checks are recorded below; failed or blocked checks remain visible
- [ ] Current PR checks reviewed separately from push checks; no budget reductions, skipped regressions or repeated runs selected solely to obtain green
- [ ] CHANGELOG updated under `## [Unreleased]` (for user-visible changes)

## Test plan

<!-- How to verify this manually. URLs, accounts, sample data, expected outcomes. -->

## Verification evidence

<!-- Record the tested commit/snapshot and any uncommitted inputs. Use private
artifact references and sanitized results; never paste credentials or session data.
Local checks do not establish hosted CI or deployed-service success. -->

Tested revision / snapshot:

| Check / command                                       | Result (passed / failed / blocked / not applicable) | Evidence or reason |
| ----------------------------------------------------- | --------------------------------------------------- | ------------------ |
| Focused regressions                                   |                                                     |                    |
| Typechecks, lint, coverage, build and bundle budget   |                                                     |                    |
| Database, migrations and affected browser journeys    |                                                     |                    |
| Mobile + desktop quality and CSP                      |                                                     |                    |
| Dependency/action policy and applicable native checks |                                                     |                    |
| Current PR required checks                            |                                                     |                    |

Remaining failures, external checks or release prerequisites:

## Screenshots / recordings

<!-- For UI changes - before/after. Delete the section if not applicable. -->

## Linked issues

<!-- Closes #123 -->
