# Task: independent review b of SL2 (shared file lock, stale-lock race)

Type: review

## Goal
The second SL2 gate review was held (JEV objects to muse) and its replacement was dropped. Review SL2
independently. Branch `agent/codex/store-lock-stale-race`; diff `git diff 828d81430983e34fc6b352a8d486cd7379361172 e29c3b0e75d7db91879b6c5c9475dbafe8cbc653`. Brief: `tasks/store-lock-stale-race.md`.
High impact: both journals (assessments and plans) depend on this lock.

Files:
- tasks/reviews/store-lock-stale-race-review-b-2026-12-04.md
- tasks/reviews/store-lock-stale-race-review-b-2026-12-04.verdict.json

## Focus
- Mutual exclusion: can two processes ever be inside `fn` at once? Walk through stale takeover with three
  waiters (rename-to-tomb, inode + mtime check, link-back), and release when the lock was taken over.
- `removeStaleLock` never throws and never leaves a tomb file; the link-back collision case.
- Expiry edge (final attempt), `A2M_STORE_LOCK_WAIT_MS` fallbacks, error texts for both stores.
- `src/plan.mjs` behaviour change (2 s → 15 s wait) and its callers.
- Tests: each acceptance criterion in the brief has a test that fails on main.

## Output
docs/review-verdict.md format. Finding headings `### <id> — <summary> (<severity>)`; same ids and severities
in the JSON. No findings → the line `No findings.` under the Findings heading.
verdict JSON: task=store-lock-stale-race, reviewer=<agent>/<model>, base=828d81430983e34fc6b352a8d486cd7379361172, head=e29c3b0e75d7db91879b6c5c9475dbafe8cbc653.

## How to verify
```bash
node -e 'JSON.parse(require("node:fs").readFileSync("tasks/reviews/store-lock-stale-race-review-b-2026-12-04.verdict.json","utf8"))'
```

## Constraints
- Independent review; never edit implementation files. Do not merge or push.
