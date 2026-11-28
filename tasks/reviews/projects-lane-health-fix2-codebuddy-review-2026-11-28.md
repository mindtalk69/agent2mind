# Independent review — projects-lane-health-fix2 (codebuddy)

- task: `projects-lane-health-fix2`
- brief: `tasks/agent-muse-projects-lane-health-fix2.md` (on `main`)
- base: `2da2c31` (round-2 head) → head: `b5ef806`
- reviewer: `codebuddy/hy3`
- verdict: **accept**

## Scope

`git diff 2da2c31 b5ef806` = 3 files, +32/-21: `src/projects-audit.mjs`, `public/app.js`,
`test/projects-audit.test.mjs`. This is exactly the brief's `Files:` list; nothing else changed.
Read-only review — no implementation file was touched. Reviewed against the brief, AGENTS.md
"Current direction" rule 10, and `.agents/skills/karpathy-guidelines/SKILL.md`.

## Lead-note items — each confirmed

### Item 1 — dsh S1 / codebuddy N3: sync-throwing compute no longer pins `flight` (CONFIRMED)

`src/projects-audit.mjs:53-62`: the entry is created and `flight = entry` is assigned **before**
compute is invoked; compute is deferred through `Promise.resolve().then(compute)`, so even a
synchronous throw happens after `flight` is tracked. `.finally()` clears `flight` only when
`flight === entry`. Concrete scenario: first `get()` runs a `compute` that throws synchronously →
the returned promise rejects and `finally` clears `flight`; the second `get()` sees no flight and
starts a fresh compute (`test/projects-audit.test.mjs:153-165`, new test `recovers when compute
throws synchronously`, asserts first rejects, second returns `'recovered'`, `calls === 2`). Passes.

### Item 2 — codebuddy N2 / dsh N1: unreachable `flight.started > at` branch removed (CONFIRMED)

`src/projects-audit.mjs:47,50-64,82`: the `started` field and the `if (flight.started > at) return
flight.promise;` branch are gone; `get()` now returns `refreshAfter(flight)` for a refresh during a
running compute. Grepping `started` in `src/projects-audit.mjs` and `test/projects-audit.test.mjs`
returns no hits, so no orphan reference remains. Behaviour "refresh during a running compute queues
exactly one more run" is still covered by the two pre-existing tests at
`test/projects-audit.test.mjs:110-140` (both pass unchanged). No test needed deleting — the removed
branch had no dedicated test in the base, so the brief's "delete and name it" allowance is inert.

### Item 3 — refresh trigger moved to `archRefreshState` (operator decision) (CONFIRMED)

`public/app.js:9286-9290`: `archRefreshState()` calls `load(true, true)` then `fetchLaneAudit(true)`;
`applyRescanDocs()` (`public/app.js:9645-9660`) no longer calls it. `grep -n "fetchLaneAudit(true)"
public/app.js` yields exactly one line, `9290:    fetchLaneAudit(true);`, inside
`archRefreshState` (function spans 9279-9299). Wiring confirms the operator's choice: `#rescan`
(header) → `archRefreshState()` at `public/app.js:10345`, `#arch-refresh` → `archRefreshState()` at
`public/app.js:8848`, while `applyRescanDocs()` is bound only to `[data-rescan-apply]`
(`public/app.js:10432`, the Rescan-checked-docs modal). The stale comment in `load()` was updated
(`public/app.js:338-341`). No other caller sends a refresh; `fetchLaneAudit(false)` at
`public/app.js:341` only joins/starts a plain fetch, as before.

## Findings

### N1 (note) — `fetchLaneAudit(true)` in `archRefreshState` is fire-and-forget

`public/app.js:9290` — the refresh promise is not awaited, so `archLog('State refreshed')` and the
`toast('state refreshed')` on the following lines can paint before the queued
`/api/projects/audit?refresh=1` response updates the lane-health cells. Concrete scenario: a slow
audit endpoint leaves the operator looking at a "state refreshed" confirmation over stale lane
health for the duration of the queued fetch. This mirrors the previous `applyRescanDocs` behavior
and is consistent with the brief (it specifies the call placement, not awaiting); the browser-side
`fetchLaneAudit` coalescing at `public/app.js:1641-1674` still guarantees the refresh runs. Nonblocking.

### N2 (note) — compute now starts one microtask after `get()`

`src/projects-audit.mjs:55` — `Promise.resolve().then(compute)` defers invocation, whereas the base
called `compute()` synchronously inside `startCompute()`. Concrete scenario: a caller inspecting
`compute`'s side effects immediately after `get()` returns would observe them a tick later. No
current caller relies on synchronous invocation, and this deferral is the brief's suggested fix for
the sync-throw bug; documented here only as a timing nuance for maintainers. Nonblocking.

## Checks performed

- `git diff --stat 2da2c31 b5ef806`: 3 files, +32/-21; all within the brief's `Files:` allowlist.
- `node --check src/projects-audit.mjs` — pass; `node --check public/app.js` — pass.
- `node --test test/projects-audit.test.mjs`: 11 tests, 11 pass, 0 fail (includes the new sync-throw test).
- `grep -n "fetchLaneAudit(true)" public/app.js`: one hit, line 9290, inside `archRefreshState`.
- `grep -n "fetchLaneAudit" public/app.js`: lines 341 (`false`), 1641 (definition), 9290 (`true`).
- `npm test`: 1296 tests, 1296 pass, 0 fail, 0 skipped (~52 s).
- Button wiring checked: `#rescan`/`#arch-refresh` → `archRefreshState`; `[data-rescan-apply]` →
  `applyRescanDocs`; confirms the refresh trigger move is to the intended UI actions.
- `git status --short`: clean before writing the two report files (no stray implementation edits).
- Karpathy rules 1-4: surgical 3-file change, no new dependencies/abstractions, a failing-scenario
  test added for the bug fix, and the brief's exact verify commands run green.

## Areas not verified

- No browser/live dashboard: the UI refresh path (`#rescan`/`#arch-refresh` click → DOM cell update)
  was verified by static wiring and code reading, not exercised in a running page.
- No servers started on 7317/7417 and no external network, per constraints; the queued
  `?refresh=1` request was not observed against a live `/api/projects/audit` endpoint.
- `fetchLaneAudit(true)` fire-and-forget timing (N1) was not measured end-to-end; the coalescing
  logic was read, not timed.
- No test deletes were needed for item 2; verified by reading the full base test file, not by
  running a base-worktree test comparison.
- The operator decision itself (Refresh state, not Rescan docs, is the trigger) was taken as given
  from the brief; its product correctness was not re-argued.
