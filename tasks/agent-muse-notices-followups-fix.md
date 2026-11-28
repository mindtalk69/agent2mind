# Task: notices follow-ups review fixes

Type: ui

## Goal
codex rejected `agent/muse/notices-followups` (B1), dsh accepted with the same item as should-fix. Fix both review items.

Files:
- test/notices.test.mjs
- test/notices-view.test.mjs
- public/notices-view.js

## Scope
- In scope:
  1. codex B1 / dsh N1: the notices-route test writes its failed run with a fixed `finished` (2026-11-28T16:05Z) while the
     spawned server filters with the real clock, so from 2026-12-12 the run ages out and the test fails. Make the fixture's
     `finished` relative to the current time (e.g. one hour ago) everywhere the server's real clock is involved.
  2. codex S1 / dsh N2: the overflow-ring CSS check finds the default rule with `indexOf`, which also matches the suffix of the
     light-theme selector. Match each full selector at a rule start (e.g. a regex anchored at line start / after `}`), so
     deleting only the default rule fails the test.
  3. dsh N3: update the `A2M_NOTICES` header comment to list `dismissSucceeded`.
- Out of scope - do NOT touch: other files.

## Acceptance criteria
- [ ] Show (in the report) that deleting only the default `.atomic-overflow.has-notice-alert` rule makes the test fail.
- [ ] `npm test` green.

## How to verify
```bash
node --test test/notices.test.mjs test/notices-view.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codex.
