# Task: lane-health review fixes (Projects tab)

Type: ui

## Goal
Both reviewers accepted `agent/muse/projects-lane-health` with the same two should-fix items. A cold
`/api/projects/audit` runs 12 project audits (6-12 s). Fix them on that branch before merge.

Files:
- src/server.mjs
- public/app.js
- src/projects-audit.mjs
- test/projects-audit.test.mjs

## Scope
- In scope:
  1. Client refresh only on Rescan (codebuddy S1, dsh S2): `load(refresh)` must call `fetchLaneAudit(false)`;
     only the Projects Rescan action (the handler that calls `load(true)` from the projects toolbar) asks for
     `fetchLaneAudit(true)`. The ~27 other `load(true)` call sites (Apply, add/remove agent, provider bind...)
     must no longer send `?refresh=1`.
  2. Refresh during an in-flight fetch (codebuddy S2, dsh N2): if `fetchLaneAudit(true)` is called while a
     non-refresh fetch is in flight, remember it and send one `?refresh=1` request right after that fetch
     settles (no parallel duplicate). Paint only the newest result.
  3. Server in-flight coalescing (codebuddy N1, dsh S1): concurrent requests share one computation. Keep one
     pending promise; a cold or expired cache request awaits it; `?refresh=1` while a computation is running
     awaits that one, unless it started before the refresh request arrived - then start one more after it
     (at most one queued). Put the cache + coalescing in `src/projects-audit.mjs` as
     `createProjectsAuditCache({ compute, ttlMs = 5 * 60e3, now = Date.now })` returning `{ get({ refresh }) }`
     so it can be tested; server.mjs uses it with `compute` = the existing 12-project loop.
- Out of scope - do NOT touch: anything else; the endpoint shape; other tabs.

## Acceptance criteria
- [ ] Tests for `createProjectsAuditCache` with a fake `compute` and fake clock: two concurrent `get()` → compute
      once; cached within TTL → no compute; after TTL → compute; `get({ refresh: true })` during a running compute
      started earlier → exactly one more compute after it; a compute that throws does not poison the cache.
- [ ] Manual: name the Rescan handler you changed and list in the report that no other `load(true)` path sends
      `?refresh=1` (grep output).
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check src/server.mjs && node --check public/app.js && node --check src/projects-audit.mjs
node --test test/projects-audit.test.mjs
npm test
```

## Constraints
No new dependencies. Do not start servers on 7317/7417. Tests that spawn `src/server.mjs` must pass
`A2M_FLEET_AUDIT: 'off'` (test/test-server-env.test.mjs enforces it). Follow
`.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default. Reviewers: codebuddy + dsh.
