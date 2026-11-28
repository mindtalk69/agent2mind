# Task: notices follow-ups (PRD T10d+)

Type: ui

## Goal
Three small leftovers from the T10d reviews (merged 2834d64).

Files:
- public/app.js
- src/notices.mjs
- test/notices-view.test.mjs
- test/notices.test.mjs

## Scope
- In scope:
  1. dsh r4 should-fix: in `dismissNoticesRequest` (public/app.js), when the POST returns `r.ok` but `r.json()` fails, the
     dismiss did succeed: do not toast "dismiss failed"; still force-refresh and toast "notice dismissed".
  2. dsh/codex r4 note: the overflow-ring CSS test only checks selectors exist. Assert the rule bodies for
     `.atomic-overflow.has-notice-alert` (default and light theme) contain a `box-shadow` with `var(--error)` (parse the
     rule body; a `{}` body must fail the test).
  3. Old failures: `runFailures` (src/notices.mjs) skips runs whose `finished` is older than 14 days (`RUN_MAX_AGE_DAYS = 14`,
     exported); a run with no parseable `finished` is kept. On this host October runs from sim-koreksi/sapa-bnn still show.
- Out of scope - do NOT touch: other files.

## Acceptance criteria
- [ ] Tests for each item (item 1: extract the decision into a small pure helper in notices-view.js or test the branch
      another way and say how; item 2 fails with an empty rule body; item 3 with runs 13 and 15 days old and one without a date).
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check public/app.js && node --check src/notices.mjs
node --test test/notices.test.mjs test/notices-view.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codebuddy (codex if codebuddy is rate limited).
