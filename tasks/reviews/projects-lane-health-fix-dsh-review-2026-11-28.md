# Independent review — projects lane health refresh fixes (projects-lane-health-fix)

- Task: `projects-lane-health-fix`
- Branch: `agent/muse/projects-lane-health-fix`, base `8394018`, head `2da2c31`
  (`git merge-base --is-ancestor 8394018 2da2c31` confirms the base)
- Round 1: `projects-lane-health` (`a2ca240..8394018`), reviewed by dsh and codebuddy
- Brief: `tasks/agent-muse-projects-lane-health-fix.md` (committed on main)
- Guidance: `AGENTS.md` "Current direction" rule 10 (karpathy-guidelines), read in full
- Reviewer: `dsh/deepseek-flash`, 2026-11-28
- Verdict: **accept** — all four round-1 should-fix items are resolved; no blocking finding; one
  new non-blocking should-fix (S1) and four notes (N1–N4) remain.

## What was reviewed

`git diff --stat 8394018 2da2c31` is 4 files, +197/−31: `public/app.js`,
`src/projects-audit.mjs`, `src/server.mjs`, `test/projects-audit.test.mjs`. Every changed file is in
the brief's `Files:` allowlist. The combined diff from the round-1 base
(`git diff --name-status a2ca240 2da2c31`) is the same four files plus `public/style.css`, all in
the allowlist. `git diff 8394018 2da2c31 -- data/ package.json package-lock.json public/style.css
src/audit-schedule.mjs src/fleet-audit.mjs` is empty; no dependency, generated data or adjacent
implementation change is present.

The fix was read with its surrounding code: `load()` at `public/app.js:327-345`, the lane-health
client block at `public/app.js:1606-1674`, `archRefreshState` at `public/app.js:9279-9295`,
`openRescanDocs`/`applyRescanDocs` at `public/app.js:9624-9660` and the Projects toolbar bindings in
`public/index.html:284,425` / `public/app.js:10432`, the cache at `src/projects-audit.mjs:37-89`,
and the server route and cache wiring at `src/server.mjs:103-122,821-827` (inside the global
`authorized()` gate). No implementation file was edited by this review.

## Round-1 should-fix resolution

| Round-1 item | Status | Evidence |
|---|---|---|
| dsh S1 / codebuddy N1 — no server in-flight coalescing; concurrent requests each run the 12-project audit | **resolved** | `createProjectsAuditCache` (`src/projects-audit.mjs:43-89`) keeps one `flight`; a cold/expired `get()` awaits it, a refresh queues at most one post-flight run. Server uses it at `src/server.mjs:108-122,823`. Tests at `test/projects-audit.test.mjs:75-153`: two concurrent `get()` → one compute; refresh during a running compute → exactly one more; repeated refreshes → one queued run. |
| dsh S2 / codebuddy S1 — generic `load(true)` forces `?refresh=1` for unrelated actions | **resolved** | `load()` now calls `fetchLaneAudit(false)` unconditionally (`public/app.js:341`). The only `fetchLaneAudit(true)` is `applyRescanDocs()` (`public/app.js:9658`). All 28 `load(true)`/`load(true, true)` call sites go through `load()`, so none sends `?refresh=1` to `/api/projects/audit`; grep evidence below. |
| codebuddy S2 / dsh N2 — a refresh requested during an in-flight fetch is dropped | **resolved** | `fetchLaneAudit()` remembers a refresh in `laneAuditRefreshQueued` (`public/app.js:1644-1647`) and the single flight loop sends one `?refresh=1` request after the current fetch settles (`public/app.js:1651-1668`), painting each result before the next request. No parallel duplicate. |
| codebuddy N2 / dsh N3 — route/cache and app copy not covered by automated tests | **carried as N4** | The fix adds six `createProjectsAuditCache` tests but still no route test or client-loop test. The brief only required cache tests; round 1 already flagged the route gap. |
| dsh N4 — app copy of `laneHealthCell` untested | **unchanged** | `laneHealthRule` is untouched by this fix; the round-1 maintenance note still stands. |
| dsh N1 — cold cache runs 12 audits on the request path | **unchanged** | Coalescing removes duplicate work but the first cold/refresh request still runs the sequential loop; unchanged by this fix and still the brief's accepted trade-off. |

The fix also introduces one new non-blocking should-fix (S1) in the helper's synchronous-throw
bookkeeping; it does not affect the server route because `src/server.mjs` passes an `async compute`.

## Lead questions

### 1. The header "Refresh state" does not refresh lane health — acceptable?

**Yes under this brief.** `applyRescanDocs()` is the handler named by the brief: it is the Projects
toolbar's "Rescan checked docs" action (`public/index.html:284` → `openRescanDocs` → the modal's
`data-rescan-apply` at `public/app.js:10432`), and it calls `fetchLaneAudit(true)` after
`await load(true)`. The header `#rescan` (`public/index.html:112`) and the Architecture
`#arch-refresh` (`:425`) both call `archRefreshState()` (`public/app.js:9279`), which calls
`load(true, true)` at `:9286`; `load()` then calls `fetchLaneAudit(false)`, so lane health is
repainted from the server's up-to-5-minute cache. That matches the brief's "only the Projects
Rescan action" scope; making the header force a fresh audit would be a new scope decision. See
N3 for the UX note.

### 2. `createProjectsAuditCache`: `flight.started > at`, queued refresh after a failed compute, cache and throws

- **`flight.started > at` (`src/projects-audit.mjs:84`)**: with a monotonic clock a live `flight`
  always records `started` in `startCompute()` before any later `get()` reads `at`, so
  `started <= at` and this branch is unreachable in normal operation. It is the logically correct
  guard if time could move backwards or `now()` were reentrant, and strict `>` is conservative when
  the two timestamps are equal (one more run is queued). See N1; no behavior change is needed.
- **Queued refresh after a failed compute**: `refreshAfter()` uses
  `entry.promise.then(run, run)` (`src/projects-audit.mjs:70`), so the queued run starts on
  rejection as well as resolution. An ad-hoc module probe confirmed a refresh queued behind a
  rejecting first compute still ran a second compute and resolved with its value (`calls = 2`).
  The committed "does not poison the cache" test (`test/projects-audit.test.mjs:142-153`) covers a
  cold failure followed by a successful retry, not a queued refresh behind a failure; the latter is
  by inspection plus the probe.
- **Cache not poisoned by a throw**: `cachedAt`, `cachedValue` and `hasCache` are assigned only
  after `await compute()` resolves (`src/projects-audit.mjs:52-61`), so a throw leaves them
  untouched. The committed test asserts a rejected `get()` is followed by a fresh compute.

### 3. No other `load(true)` path sends `?refresh=1`

Confirmed. `grep -n 'fetchLaneAudit' public/app.js` returns only the definition (`:1641`), the
unconditional `fetchLaneAudit(false)` in `load()` (`:341`), and `fetchLaneAudit(true)` in
`applyRescanDocs()` (`:9658`). `grep -n 'load(true' public/app.js` finds 28 call sites (Apply,
add/remove agent, provider bind, lane apply, docs apply, `archRefreshState`, etc.); all of them
funnel through `load()`, whose audit call is always `fetchLaneAudit(false)`. The only code that
appends `?refresh=1` is the client fetch inside the flight loop (`public/app.js:1653`), reached
with `wantRefresh = true` only from a direct `fetchLaneAudit(true)` or a queued refresh. No other
`/api/projects/audit` caller exists (`grep -rn 'projects/audit' public src test`: client
`public/app.js:1653`, server route `src/server.mjs:821`).

## Manual criterion (brief: name the Rescan handler and show no other `load(true)` path refreshes)

- **Handler changed**: `applyRescanDocs()` at `public/app.js:9641`; the Projects toolbar button is
  `#rescan-docs` "Rescan checked docs" at `public/index.html:284`, opened by `openRescanDocs()`
  (`public/app.js:9624`) and applied by the modal's `[data-rescan-apply]` click
  (`public/app.js:10432`). It calls `await load(true)` then `fetchLaneAudit(true)` at
  `public/app.js:9658`.
- **No other path**: grep output above — 28 `load(true)` call sites, one `fetchLaneAudit(false)` in
  `load()`, one `fetchLaneAudit(true)` in `applyRescanDocs()`; no other audit caller.
- **Branch evidence**: the branch carries no muse implementation report; this review supplies the
  manual evidence that the brief asks the implementer to record.

## Checks performed (observed output)

1. Scope: `git diff --stat 8394018 2da2c31` → 4 files, +197/−31; `git diff --name-status a2ca240
   2da2c31` → 5 files, all in the brief's allowlist; data/package/lockfile and adjacent-module
   diffs are empty, and `public/style.css` is unchanged from round 1 (still in the allowlist).
   `git diff 8394018 2da2c31 --check` → clean.
2. Syntax: `node --check src/server.mjs && node --check public/app.js && node --check
   src/projects-audit.mjs && node --check test/projects-audit.test.mjs` → pass (4/4).
3. Targeted tests: `node --test test/projects-audit.test.mjs` → **10 tests, 10 pass, 0 fail, 0
   skipped, 0 todo** (122 ms). The six new cache tests cover concurrent `get()` once, TTL hit and
   expiry, refresh bypass, one queued refresh during a running compute, coalesced repeated
   refreshes, and an asynchronously rejecting compute not poisoning the cache (the synchronous-throw
   gap is S1).
4. Full suite: `npm test` → **1295 tests, 1295 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**
   (18.9 s). This is +6 over round 1's 1289, matching the six new tests.
5. Client refresh audit: `grep -n 'fetchLaneAudit' public/app.js` → definition `:1641`,
   `fetchLaneAudit(false)` `:341`, `fetchLaneAudit(true)` `:9658` only. `grep -n 'load(true'
   public/app.js` → 28 call sites, all routed through `load()`.
6. Cache semantics: ad-hoc `node` probe (no repo edits) — a refresh queued behind a rejecting
   compute still ran and resolved a second compute (`calls = 2`); a refresh arriving during the
   queued post-flight compute was coalesced into that already-started run (`calls = 2`), which is
   the documented "at most one queued" cap (N2); a synchronous throw from `compute` left the
   rejected flight stuck across three non-refresh `get()` calls (`calls` stayed 1, and stayed 2
   after a cached value), while a refresh recovered (S1). The probes are not committed tests.
7. Static review of the server route: the route is inside the global `authorized()` gate, now
   `await projectsAuditCache.get({ refresh: ... === '1' })` in a `try/catch` returning a 500
   `{ ok: false, error }` on failure (`src/server.mjs:821-827`); the compute body is the old
   12-project loop verbatim (`:108-122`), so the payload shape is unchanged.
8. Static review of the client loop: one flight, sequential requests, `paintLaneCells()` after each
   result, queued flag consumed before the next request, and `laneAuditFlight = null` only in
   `finally` (`public/app.js:1641-1674`). No interleaving can lose a queued refresh (no `await`
   between the queued check and the `finally`).
9. Karpathy/rule 10: the fix is surgical (4 allowlisted files, no adjacent refactor, no new
   dependency), reuses the existing `esc`/paint patterns, and the new abstraction is the one the
   brief mandates. The only speculative-looking code is the unreachable guard in N1; it does not
   change behavior.

## Findings

### S1 (should-fix) — a synchronous throw from `compute` leaves `flight` stuck and blocks later non-refresh `get()` calls

File: `src/projects-audit.mjs:63` (the `flight = entry` assignment; `finally` at `:59-61`)

`startCompute()` invokes the async IIFE before assigning `flight = entry`. If `compute()` throws
synchronously, the async IIFE's `finally` runs while `flight` is still the previous entry (or null),
so `if (flight === entry) flight = null` does not clear the new entry; the assignment then publishes
a rejected `flight` that is never cleared. Concrete probe: with
`compute: () => { calls++; throw new Error('boom') }`, the first `get()` rejects (`calls = 1`) and
three further non-refresh `get()` calls all return the same rejected promise without calling
`compute` again (`calls` stays 1). With a cached value whose TTL has expired, the same synchronous
throw blocks non-refresh reads (`calls` stays 2) until a `get({ refresh: true })`, which recovers by
starting a new compute. The brief's "a compute that throws does not poison the cache" case is
therefore only partly met: the committed test uses `Promise.reject(...)`
(`test/projects-audit.test.mjs:142-153`), which goes through the awaited-rejection path and is
handled correctly; a synchronous throw is not covered. The shipped route is unaffected because
`src/server.mjs:109` passes an `async compute()`, whose synchronous throws become rejections.
Suggested fix: assign `flight = entry` before invoking the async IIFE (or wrap the compute as
`Promise.resolve().then(compute)`), and add a test whose fake compute throws synchronously.

### N1 (note) — `flight.started > at` is unreachable with a monotonic clock

File: `src/projects-audit.mjs:84`

A live `flight` records `started` in `startCompute()` (`:51`) before any later `get()` reads `at`
(`:79`), so `started <= at` and the "a computation that started after the refresh arrived already
covers it" branch never runs; the `if (!flight)` return at `:81` already handles the no-flight
case. The guard is harmless and logically correct if time could go backwards or `now()` were
reentrant, and strict `>` is conservative when the timestamps are equal (it queues one more run).
Concrete scenario: `get({ refresh: true })` called two seconds into a running compute sees
`started = T` and `at = T + 2000`, so it falls through to `refreshAfter()`, as intended. No fix
required; the comment overstates a case the implementation cannot reach.

### N2 (note) — a refresh during the queued post-flight compute is served by that already-started run

File: `src/projects-audit.mjs:68` (short-circuit) and `:85` (`refreshAfter`)

`refreshAfter()` returns the existing `queued` promise whenever one is set, so a refresh that
arrives while the queued post-flight compute is running is satisfied by that compute even though it
started before the request. Concrete scenario: tab A requests a refresh during compute A, so B is
queued; while B runs, tab B (or a third Rescan) requests a refresh and receives B's result, which was
started before its request and can be one audit pass (~8–12 s) old. This is the brief's explicit
"at most one queued" cap, and the single-tab client serializes its requests (it never sends a
second refresh until the first response settles), so it needs concurrent clients/tabs to occur.
Note only; if the cap is relaxed later, compare the queued run's `started` with the request time and
queue one more.

### N3 (note) — header "Refresh state" repaints lane health from the cache, not fresh

File: `public/app.js:9286` (`archRefreshState` → `load(true, true)`)

`archRefreshState()` is bound to the header `#rescan` (`public/index.html:112`) and the Architecture
`#arch-refresh` (`:425`). It reloads `/api/state` but `load()` calls `fetchLaneAudit(false)`, so the
lane-health cells are served from the server's up-to-5-minute cache. Only the Projects toolbar
"Rescan checked docs" → `applyRescanDocs()` (`public/app.js:9658`) forces `?refresh=1`, and that
path rewrites docs first. This matches the brief's "only the Projects Rescan action" scope and is
acceptable for this task; it is a UX note that the prominent header refresh does not freshen lane
health, and adding a second forcing path would be a new scope decision.

### N4 (note) — the new client loop and route wiring still have no automated test

File: `public/app.js:1641` (client loop); route at `src/server.mjs:821`

The six new tests exercise only `createProjectsAuditCache` (`test/projects-audit.test.mjs:75-153`).
`npm test` still does not exercise `laneAuditFlight`/`laneAuditRefreshQueued`, the
`GET /api/projects/audit` route's use of the cache, or the `applyRescanDocs()` → `?refresh=1`
wiring, so a future regression in those paths would stay green. This is not a brief requirement
(the brief's acceptance tests target the cache), and round 1 already noted the route gap; a small
handler-level test with an injected compute, or a client fixture, would close it.

## Areas not verified

- End-to-end route coalescing and latency were not re-measured: no server was started (the task
  forbids 7317/7417; a spare-port harness was not needed for the cache logic). The cache semantics
  are unit-tested and the route wiring is a direct `await projectsAuditCache.get(...)`.
- No browser session or real Rescan click: the header/toolbar split, the client queueing loop and
  the modal wiring were verified by reading `public/app.js`/`public/index.html`, not in a browser.
- No real audit compute: `scanAllAsync()` + 12 `runFleetAudit()` calls and any provider-credit
  reads were not run in this review; only the cache helper was exercised with fake computes.
- The ad-hoc queue probes (queued refresh behind a failed compute; refresh during the queued run)
  are not committed tests.
- No visual pill/theme rendering check; `public/style.css` is untouched by this fix and was reviewed
  in round 1.
- The branch has no muse implementation report; the brief's manual criterion is supplied by this
  review's grep evidence, not by a branch artifact.

## Verdict

**Accept.** The three round-2 goals are implemented and the four round-1 should-fix items are
resolved: `load()` no longer forces an audit refresh, the single `applyRescanDocs()` path does, the
client queues a refresh instead of dropping it or running parallel requests, and the server shares
one computation with at most one queued refresh. The new cache tests pass 10/10, `npm test` is
1295/1295, and the syntax checks are clean. S1 is a non-blocking helper bookkeeping bug for a
synchronous throw (the server's `compute` is async, so the shipped route is unaffected); N1–N4 are
notes/UX/test-hardening. None is merge-blocking.
