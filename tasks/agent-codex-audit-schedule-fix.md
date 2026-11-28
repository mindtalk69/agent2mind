# Task: one scheduled audit across dashboard processes (T10c fix)

Type: core

## Goal
`startAuditSchedule` (src/audit-schedule.mjs, merged in T10c) runs in every dashboard process. On this
host two run at once (system service on 7317 and user unit on 7417) with the same `data/` dir. After
the 2026-11-28 22:46 restart both read `data/fleet-audit-state.json` before either wrote it, both found
the audit due, and the inbox got 20 fleet-audit reports instead of 12 (several projects twice). A
credit notice can be duplicated the same way. Make one tick at a time win across processes.

Files:
- src/audit-schedule.mjs
- test/audit-schedule.test.mjs

## Scope
- In scope:
  1. In `scheduleTick`, take an exclusive cross-process lock before reading the state file:
     `<stateFile>.lock` created with `fs.openSync(lock, 'wx', 0o600)`, holding `{ pid, at }`. If it exists
     and is younger than `LOCK_STALE_MS = 30 * 60e3` (by its `at`, or mtime if unreadable), return
     `{ credits: null, audits: [], posted: [], skipped: 'locked' }` without doing anything. An older lock
     is stale: remove it and take it (one retry only). Release the lock in `finally` (only if this tick
     created it).
  2. Read the state file only after the lock is held, so the second process sees the first one's
     `lastAuditAt` / `lastCreditsAt` and does nothing.
  3. `startAuditSchedule` stays the same apart from passing through `skipped` (no report when skipped).
- Out of scope - do NOT touch: other files, intervals, notice text, the server wiring.

## Acceptance criteria
- [ ] Regression test: two `scheduleTick` calls started concurrently (same temp state dir, fake deps whose
      scan/refresh await a short delay) → exactly one audits and posts, the other returns `skipped: 'locked'`;
      inbox has one event per project.
- [ ] Test: sequential second tick (lock released) sees the state and does nothing; a stale lock (older than
      30 min) is taken over; a fresh lock from another pid is respected; the lock file is gone after a tick
      that threw.
- [ ] Existing audit-schedule tests unchanged and green; `npm test` green; `node --check src/audit-schedule.mjs`.

## How to verify
```bash
node --check src/audit-schedule.mjs
node --test test/audit-schedule.test.mjs
npm test
```

## Constraints
No new dependencies. Never read or print a provider key. Tests must not touch the network or the real
`data/` dir. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default. Reviewers: codebuddy + muse.
