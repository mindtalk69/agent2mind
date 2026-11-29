# Task: T12 test hardening - exact backup assertion, new-file branch (dsh B3/B4)

Type: core

## Goal
Your T12 follow-ups (merged; `writeStrategyAtomic` backs up via `backupFile` before writing) left two test gaps
from dsh's review (tasks/reviews/t12-followups-dsh-review-2026-11-29.md, B3 and B4):

- **B3:** the end-to-end Apply test finds "a `.agent2mind.bak.*` file" next to the strategy file, so a backup left
  by an earlier step in the same temp dir would also match. Make it exact: list backups before `applyPlan`, then
  assert exactly one new backup appeared after it, mode 600, and its content equals the strategy file content
  from before Apply.
- **B4:** the "new file gets no backup" branch is untested. Add a test: `writeStrategyAtomic` (or the exported
  path that reaches it; do not export new symbols from src/) on a path that does not exist yet → file written,
  zero `.agent2mind.bak.*` files in that dir.

Files:
- test/strategy-removed.test.mjs

## Scope
- In scope: tests only, in the one file above.
- Out of scope - do NOT touch: anything in src/, other tests, the real data/ directory.
  If B4 cannot be reached without changing src/, write the B3 fix only and say why in your report.

## Acceptance criteria
- [ ] B3 assertion is exact (count before/after, mode 600, content match).
- [ ] B4 test exists (or the report explains why it cannot without src changes).
- [ ] Temp dirs cleaned up; nothing written into the repo's data/.
- [ ] `npm test` green.

## How to verify
```bash
node --test test/strategy-removed.test.mjs
npm test
git status --short data/   # must print nothing
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.
Reviewers: dsh.
