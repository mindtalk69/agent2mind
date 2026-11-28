# Task: notices feed review fixes (T10d part a)

Type: core

## Goal
muse accepted `agent/codex/notices-feed` with one should-fix (S1): fleet-audit reports swamp the feed (on this host
48 of 55 notices, 44 of 51 unread, mostly duplicates from a fixed double-run bug). Also add one failure case found
on 2026-11-29: codebuddy answered `429 usage exceeds frequency limit ... reset at 2026-11-29 14:02:12 UTC+8` and
`agent-dispatch` still wrote `state=done exit=0 commits=0`, so `runFailures` (failed state only) never saw it.

Files:
- src/notices.mjs
- test/notices.test.mjs

## Scope
- In scope:
  1. `collectNotices`: keep only the newest `audit` notice per project (by `at`); audit notices never count as unread.
  2. `runFailures`: also include runs with `state=done` and `commits=0` whose log tail `classifyFailure` classifies as
     `rate_limit`, `credits` or `auth` (a "done" run that produced nothing because the provider refused). Other
     done runs stay ignored. For `rate_limit`, when the log carries an absolute reset (`reset at <date time> UTC+N`),
     put it in the title as `resets <YYYY-MM-DD HH:MM> UTC+N` (keep the existing `resets in <n> min` form when only a
     relative time is known). Parse it in notices.mjs; do not edit delegation.mjs.
- Out of scope - do NOT touch: other files, the API shape.

## Acceptance criteria
- [ ] Tests: 4 audit copies for one project + 1 for another -> 2 audit notices, unread unchanged by them; a done/0-commit
      run whose log has the 429 line above -> plan-limit notice titled `Codebuddy hit its plan limit - resets 2026-11-29 14:02 UTC+8`;
      a done/0-commit run with a normal log -> ignored; a done run with commits and a 429 line -> ignored.
- [ ] `npm test` green; `node --check src/notices.mjs`.

## How to verify
```bash
node --check src/notices.mjs
node --test test/notices.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + muse.
