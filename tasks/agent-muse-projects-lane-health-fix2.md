# Task: lane-health round-2 review fixes + refresh on "Refresh state"

Type: ui

## Goal
Round 2 of `agent/muse/projects-lane-health-fix` was accepted by codebuddy and dsh with one should-fix and
notes that also match an operator decision (2026-11-28): the header/Architecture **Refresh state** button is the
lane-health refresh trigger, not "Rescan checked docs" (the audit never reads the docs it rewrites).

Files:
- src/projects-audit.mjs
- public/app.js
- test/projects-audit.test.mjs

## Scope
- In scope:
  1. dsh S1 / codebuddy N3: in `createProjectsAuditCache`, a `compute()` that throws synchronously leaves `flight`
     pinned to a rejected entry. Assign `flight = entry` before invoking compute (e.g. create the entry, set
     `flight`, then start `Promise.resolve().then(compute)`), and clear it in `finally` as today. Add a test: a
     compute that throws synchronously → the first `get()` rejects, the next `get()` runs compute again.
  2. codebuddy N2 / dsh N1: remove the unreachable `flight.started > at` branch (and the `started` field if then
     unused). Behaviour stays: a refresh during a running compute queues exactly one more run after it.
  3. Refresh trigger (operator decision): `archRefreshState()` (public/app.js, used by header `#rescan` and
     `#arch-refresh`) calls `fetchLaneAudit(true)` after its `load(true, true)`; remove the
     `fetchLaneAudit(true)` call from `applyRescanDocs`. No other caller sends a refresh.
- Out of scope - do NOT touch: anything else.

## Acceptance criteria
- [ ] New sync-throw test; existing cache tests still pass unchanged (except a test that only covered the removed
      branch, which you delete and name in the report).
- [ ] `grep -n "fetchLaneAudit(true)" public/app.js` shows exactly one call, inside `archRefreshState` (paste it).
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check src/projects-audit.mjs && node --check public/app.js
node --test test/projects-audit.test.mjs
grep -n "fetchLaneAudit(true)" public/app.js
npm test
```

## Constraints
No new dependencies. Do not start servers on 7317/7417. Tests that spawn `src/server.mjs` must pass
`A2M_FLEET_AUDIT: 'off'`. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: codebuddy + dsh.
