# Independent review — projects lane health fix2 (round 3)

- Task: `projects-lane-health-fix2`
- Branch: `agent/muse/projects-lane-health-fix2`, base `2da2c31` (round-2 head), head `b5ef806`
  (`git merge-base --is-ancestor 2da2c31 b5ef806` confirms the base; `git log 2da2c31..b5ef806` is the
  single commit `b5ef806`)
- Brief: `tasks/agent-muse-projects-lane-health-fix2.md` (committed on main, `d67b605`)
- Guidance: `AGENTS.md` "Current direction" rule 10 (karpathy-guidelines), read in full
- Reviewer: `dsh/deepseek-flash`, 2026-11-28
- Verdict: **accept** — all three round-2 items are resolved; no blocking finding; one non-blocking
  note (N1).

## What was reviewed

`git diff --stat 2da2c31 b5ef806` is 3 files, +32/−21: `public/app.js`, `src/projects-audit.mjs`,
`test/projects-audit.test.mjs`. `git diff --name-status 2da2c31 b5ef806` is exactly those three
modifications, all inside the brief's `Files:` allowlist. `git diff --check 2da2c31 b5ef806` is clean,
and the diff for `data/`, `package.json` and `package-lock.json` is empty, so there is no dependency,
generated-data or adjacent-module change. This review edited no implementation file.

The diff was read with its surrounding code: `load()` (`public/app.js:327-345`), the lane-health
client flight (`public/app.js:1641-1674`), `archRefreshState()` (`public/app.js:9279-9299`),
`applyRescanDocs()` (`public/app.js:9645-9660`), the two refresh buttons (`public/index.html:112,425`
and their handlers at `public/app.js:8848,10345`), the cache (`src/projects-audit.mjs:37-86`), the
server's async compute and route (`src/server.mjs:103-122,821-827`), and the full test file
(`test/projects-audit.test.mjs`).

## Round-2 items — resolution

| Round-2 item | Status | Evidence |
|---|---|---|
| dsh S1 / codebuddy N3 — a synchronously throwing `compute()` leaves `flight` pinned to a rejected entry | **resolved** | `startCompute()` now creates `const entry = {}`, assigns `flight = entry` at `src/projects-audit.mjs:54`, and only then starts `Promise.resolve().then(compute)` at `:55`; the `.finally` at `:60-62` therefore sees the new entry and clears it. The new test `createProjectsAuditCache recovers when compute throws synchronously` (`test/projects-audit.test.mjs:153-165`) rejects the first `get()` with `sync boom`, then gets `recovered` from a second compute (`calls = 2`). Regression proof: the new test against the old `2da2c31` helper fails 1/11 (test 11), against the head helper it passes 11/11. The shipped route is unaffected by the old bug because `src/server.mjs:109` passes an `async compute()`, whose synchronous throws become rejections; the helper is exported, so the hardening and test are still valid. |
| codebuddy N2 / dsh N1 — remove the unreachable `flight.started > at` branch (and the unused `started` field) | **resolved** | The branch at the old `src/projects-audit.mjs:84` is gone, `flight` is now `let flight = null; // { promise }` (`:47`), and `grep` finds no `started` reference in `src/projects-audit.mjs` or `test/projects-audit.test.mjs`. Behaviour is unchanged: a refresh during a running compute still goes through `refreshAfter()` (`:66-75`), which queues at most one post-flight run. No existing test was deleted: none solely covered the removed branch, and the two coalescing tests (`test/projects-audit.test.mjs:110-140`) still exercise `refreshAfter()`. |
| Operator decision — make header/Architecture Refresh state the lane-health refresh trigger and remove it from `applyRescanDocs()` | **resolved** | `archRefreshState()` calls `fetchLaneAudit(true)` at `public/app.js:9290` after `await load(true, true)` at `:9286`. `applyRescanDocs()` now only calls `await load(true)` (`:9658`); its old `fetchLaneAudit(true)` is removed. `#rescan` (`public/index.html:112` → `public/app.js:10345`) and `#arch-refresh` (`public/index.html:425` → `public/app.js:8848`) both invoke `archRefreshState()`. `grep -n 'fetchLaneAudit(true)' public/app.js` returns exactly `9290:    fetchLaneAudit(true);`. `load()`'s own audit call remains non-refreshing (`fetchLaneAudit(false)` at `:341`), so no other path sends `?refresh=1`. The docs-rescan handler rewrites docs only (`bootstrapPlan({ ..., docsOnly: true })`, `src/server.mjs:1040`) while `runFleetAudit` reads `fleet.json`, capabilities, runs and credits (`src/audit-schedule.mjs:23-64`), so dropping the audit refresh there matches the operator's reasoning. |

## Lead-note items — confirmation

1. **Sync-throwing compute.** Confirmed at `src/projects-audit.mjs:53-62`: `flight` is assigned
   before `compute` can run; the compute call is deferred through `Promise.resolve().then(compute)`,
   and `finally` clears the entry. The committed sync-throw test is present and fails on `2da2c31`.
2. **Unreachable branch removed.** Confirmed: the `flight.started > at` guard and the `started` field
   are absent from the head implementation; no leftover references.
3. **Refresh trigger move.** Confirmed at `public/app.js:9290` (added) and `:9658` (removed); the
   header and Architecture buttons both reach `archRefreshState()`, and the single `fetchLaneAudit(true)`
   call is inside it.

## Findings

### N1 (note) — header Refresh state now issues two audit requests per click

File: `public/app.js:9290` (with `load()`'s audit call at `:341`)

`archRefreshState()` awaits `load(true, true)`, and `load()` already calls `fetchLaneAudit(false)` at
`:341`. That call starts a non-refresh audit flight (or joins an existing one). The subsequent
`fetchLaneAudit(true)` at `:9290` therefore normally sees `laneAuditFlight` set and records
`laneAuditRefreshQueued`, so the client sends the `?refresh=1` request only after the first response
settles (`public/app.js:1644-1667`). Concrete scenario: click the header or Architecture "Refresh
state" while the audit cache is cold or expired; request A performs one full audit pass, then request
B performs a second full audit pass with `?refresh=1`, so the click pays two computes. With a warm
cache, A is a cheap cache hit and only B computes, which is the intended refresh. The second response
is newest and is painted last, so this is an efficiency note, not a correctness bug. It follows the
brief's prescribed "call `fetchLaneAudit(true)` after `load(true, true)`" placement and mirrors the
pattern that was previously in `applyRescanDocs()`. An optional improvement is to call
`fetchLaneAudit(true)` before `load()` (or have `load()` skip its audit call on this path) so the load
and the refresh share one flight; that would be a design change outside this brief.

## Checks performed (observed output)

1. Scope: `git diff --stat 2da2c31 b5ef806` → 3 files, +32/−21; `git diff --name-status` → only
   `public/app.js`, `src/projects-audit.mjs`, `test/projects-audit.test.mjs`; `git diff --check` →
   clean; `git diff 2da2c31 b5ef806 -- data package.json package-lock.json` → empty.
2. Ancestry: `git merge-base --is-ancestor 2da2c31 b5ef806` → success; `git rev-parse b5ef806^` is
   `2da2c3120019273c8d9969ed591f358a350ac85a`; the range is one commit.
3. Syntax: `node --check src/projects-audit.mjs && node --check public/app.js` → pass;
   `node --check test/projects-audit.test.mjs` → pass (3/3 changed JS files).
4. Targeted tests: `node --test test/projects-audit.test.mjs` → **11 tests, 11 pass, 0 fail, 0
   cancelled, 0 skipped, 0 todo** (139 ms).
5. Regression proof: copied the head test file over the `2da2c31` helper in a temporary directory
   (`/tmp`, no repo edit) → test 11 `recovers when compute throws synchronously` fails, 10 pass, 1
   fail; the same test with the head helper → 11 pass, 0 fail.
6. Full suite: `npm test` → **1296 tests, 1296 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (19.4 s),
   i.e. +1 over round 2's 1295, matching the single new test. No server was started by this review;
   the pre-existing listeners on 7317/7417 were not touched.
7. Refresh wiring: `grep -n 'fetchLaneAudit(true)' public/app.js` → exactly
   `9290:    fetchLaneAudit(true);`. `grep -n 'fetchLaneAudit' public/app.js` → definition `:1641`,
   `fetchLaneAudit(false)` at `:341` in `load()`, `fetchLaneAudit(true)` at `:9290` in
   `archRefreshState()`, and no other call. `applyRescanDocs()` now has only `await load(true)` at
   `:9658`.
8. Button wiring: `#rescan` (`public/index.html:112`) is bound at `public/app.js:10345`;
   `#arch-refresh` (`public/index.html:425`) is bound at `public/app.js:8848`; both call
   `archRefreshState()`.
9. Removed branch: `grep -n 'started' src/projects-audit.mjs test/projects-audit.test.mjs` → no
   matches; the `flight.started > at` branch is absent.
10. Static review of the client flight: one `laneAuditFlight`, sequential requests, `paintLaneCells()`
    after each response, queued flag consumed before the next request, and `laneAuditFlight = null`
    only in `finally` (`public/app.js:1641-1674`). The refresh cannot be lost or paint out of order.
11. Static review of the server route: `GET /api/projects/audit` remains inside the global
    `authorized()` gate and awaits `projectsAuditCache.get({ refresh: ... === '1' })` in a `try/catch`
    returning HTTP 500 `{ ok: false, error }` (`src/server.mjs:821-827`); the cache's compute body is
    unchanged and still async (`src/server.mjs:108-122`).
12. Karpathy/rule 10: the diff is surgical, confined to the brief's three files, adds no dependency,
    removes the dead branch as instructed, and the only new comment explains the flight ordering. The
    new test is a direct regression test for the round-2 S1/N3 scenario. No adjacent code was
    refactored.

## Areas not verified

- No browser session: the header/Architecture button wiring, the transient stale paint before the
  queued refresh lands, and the double-request behaviour in N1 were verified by reading
  `public/app.js`/`public/index.html`, not in a live browser.
- No live audit compute or HTTP route exercise: no server was started (7317/7417 forbidden), and
  `scanAllAsync()` plus the per-project `runFleetAudit()` calls were not run. The cache logic was
  exercised with fake computes only; the route wiring is a direct await.
- No test covers `laneAuditFlight` / `laneAuditRefreshQueued` or the `archRefreshState()` →
  `fetchLaneAudit(true)` wiring; the N1 double-request conclusion is from source inspection.
- The sync-throw regression proof used a temporary copy of the old helper and the head test in
  `/tmp`; it was not run through the server because the server passes an `async compute()`.
- No visual/theme check of the lane-health pill; `public/style.css` is untouched by this diff.
- The branch carries no muse implementation report; the manual `grep` evidence is supplied by this
  review rather than a branch artifact.

## Verdict rationale

All three round-2 items are present and correct: the synchronous-throw flight leak is fixed and
covered by a test that fails on the previous head, the dead `flight.started > at` branch and its
field are removed with no behaviour change, and the lane-health refresh trigger now lives only in
`archRefreshState()` while `applyRescanDocs()` no longer forces it. The diff is confined to the
brief's allowlist, tests are green, and no implementation file was edited by this review. N1 is an
efficiency note caused by the brief's prescribed placement, not a correctness defect, so the result
is **accept**.
