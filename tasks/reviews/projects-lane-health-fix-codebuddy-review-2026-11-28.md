# Independent review — projects lane health fix, round 2 (codebuddy/hy3)

- Base: `8394018` · Head: `2da2c31` · Fix brief: `tasks/agent-muse-projects-lane-health-fix.md`
- Original brief: `tasks/agent-muse-projects-lane-health.md` · Guidelines: `AGENTS.md` rule 10 / `.agents/skills/karpathy-guidelines/SKILL.md`
- Verdict: **accept** — no blocking or should-fix findings; four notes.

`git diff 8394018 2da2c31` touches 4 files (+197/-31): `public/app.js`, `src/projects-audit.mjs`,
`src/server.mjs`, `test/projects-audit.test.mjs`. The diff is confined to the round-2 fixes; no
implementation file was edited by this review (working tree clean after all probes).

## Round-1 should-fix items — resolution

**S1 (client refresh on every `load(true)`) — RESOLVED.** `load()` now calls
`fetchLaneAudit(false)` unconditionally at `public/app.js:341`; the comment at `:338-340` records
why. The only `fetchLaneAudit(true)` in `public/` is `applyRescanDocs()` at `public/app.js:9658`, the
Projects toolbar "Rescan checked docs" apply handler. `grep -rn "fetchLaneAudit|projects/audit" public/`
returns exactly two call sites plus the one URL construction at `public/app.js:1653`, where
`?refresh=1` is gated by `wantRefresh`. The ~27 other `load(true)` paths (Apply, assign/remove agent,
provider bind, header Refresh state, etc.) no longer send `?refresh=1`.

**S2 (refresh ignored during an in-flight fetch) — RESOLVED.** `fetchLaneAudit()` sets
`laneAuditRefreshQueued = true` when a refresh arrives during a flight (`public/app.js:1644-1646`)
and, after the current response settles and paints, loops once more with `wantRefresh = true`
(`:1664-1667`). Requests remain strictly sequential, so a pre-rescan response cannot paint over the
post-rescan one. The `finally` at `:1669-1671` still clears the flight on any throw.

**N1 (round-1 note, server in-flight coalescing) — also addressed.** `createProjectsAuditCache`
(`src/projects-audit.mjs:43-89`) keeps one pending compute and queues at most one refresh. End-to-end
probe: two simultaneous cold GETs completed in **11.5 s with the same `at`** (round 1 measured 16.2 s
with two different `at` values); warm hit 6 ms; single refresh 10.4 s with a new `at`; two concurrent
refreshes 21.7 s, distinct `at`, both HTTP 200.

## Lead questions

1. **Header "Refresh state" not refreshing lane health — acceptable as scoped.** The lead's own fix
   brief (`af035af`) explicitly requires refresh *only* from the Projects Rescan handler, so muse
   followed it; `#rescan` (`public/index.html:112`, `public/app.js:10345` → `archRefreshState()` at
   `:9279`) calls `load(true, true)` → `fetchLaneAudit(false)` by design. Staleness is bounded by the
   5-minute cache TTL and the feature is display-only, so this is not a defect. The semantic caveat
   is recorded as N1 below: `runFleetAudit` reads `fleet.json`, capabilities, runs and credits
   (`src/audit-schedule.mjs:23-64`), never the docs that "Rescan checked docs" rewrites.
2. **`createProjectsAuditCache` throw/queue behavior — verified for the production path.** A failed
   *async* compute still runs the queued refresh: `entry.promise.then(run, run)` at
   `src/projects-audit.mjs:70`; inline probe: first compute rejected `async boom`, queued refresh
   returned `v2` (2 calls). Cache is not poisoned by that throw: after a failed refresh, a later cold
   `get()` returned `v1` with no recompute. The `flight.started > at` guard is dead code (N2), and a
   *synchronously* throwing `compute` has a latent stuck-flight issue (N3) that the server's `async
   compute()` at `src/server.mjs:108` cannot reach.
3. **No other `load(true)` path sends `?refresh=1` — confirmed.** Grep output is in Checks below;
   `fetchLaneAudit` has exactly two callers and one URL construction.

## Findings

### N1 (note) — `public/app.js:9658`: the only lane-health refresh trigger rewrites docs the audit never reads; header Refresh state stays cached

`applyRescanDocs()` rewrites marker-delimited generated docs blocks through `POST /api/projects/rescan`
(`public/app.js:9644-9658`). `runFleetAudit` derives verdicts from `fleet.json`, capability evidence,
dispatch runs and credits (`src/audit-schedule.mjs:23-64`) — no project docs. Scenario: an operator
changes a lane pin or enablement and clicks the header "Refresh state" (`#rescan` →
`archRefreshState()` at `public/app.js:9279`); `load(true, true)` only issues `fetchLaneAudit(false)`,
so the lane cells keep the pre-change verdicts until the 5-minute TTL expires. Conversely, clicking
"Rescan checked docs" spends ~10 s recomputing identical verdicts. This matches the lead's explicit
round-2 scope, is display-only and bounded by the TTL, so it is a note, not a defect; if operator
semantics want a forced audit on header refresh, wire `fetchLaneAudit(true)` into `archRefreshState()`
in a follow-up rather than as part of this fix.

### N2 (note) — `src/projects-audit.mjs:84`: `flight.started > at` is unreachable with a monotonic clock

`get()` is fully synchronous: it captures `at = now()` at `:79` and reaches the guard at `:84`
without an `await`. Any `flight` present at that point was created by an earlier `get()` call, so
with `Date.now()` (or the tests' constant fake clock) `flight.started <= at` always holds and the
"a computation that started after the refresh arrived already covers it" branch never runs. Scenario
for the intended case: two rapid `get({ refresh: true })` calls during a cold compute both take the
`refreshAfter(flight)` path at `:85` and correctly coalesce into one queued run; no behavior depends
on `:84`. Harmless, but it is speculative code under karpathy rule 2 (simplicity first).

### N3 (note) — `src/projects-audit.mjs:60`: a synchronously throwing `compute` pins `flight` to a rejected entry

`startCompute()` assigns `entry.promise` from an async IIFE whose `finally` clears `flight` at `:60`,
but `flight = entry` happens at `:63`, after the IIFE has already run synchronously up to its first
`await`. If `compute()` throws synchronously rather than returning a rejected promise, the `finally`
sees the old `flight` (null), then `:63` stores the rejected entry permanently. Inline probe:
first `get()` rejected `sync boom`, and every later non-refresh `get()` returned the same rejection
with the compute called only once. The server's `compute` is `async` (`src/server.mjs:108`) and the
new test at `test/projects-audit.test.mjs:142` uses `Promise.reject`, so this is not reachable in
production; flagging it only because the helper is exported and its acceptance criterion says "a
compute that throws does not poison the cache."

### N4 (note) — `test/projects-audit.test.mjs:71`: added tests cover the cache, not the HTTP route or the app.js cell copy

The suite is now 10 tests (4 original pure helpers + 6 cache cases), up from 4. Still unautomated:
`/api/projects/audit` route placement/auth inheritance and error mapping after the rewrite at
`src/server.mjs:821-829`, per-project `{ error }` rendering, and the hand-copied `laneHealthRule` at
`public/app.js:1613-1622` versus `laneHealthCell` at `src/projects-audit.mjs:26-35`. This review
verified route behavior by live probe and the cell copy by reading; a future edit could regress
silently. Carried forward from round-1 N2.

## Checks performed

- `git diff 8394018 2da2c31`: 4 files, +197/-31, all inside the fix scope; `git status --short` clean
  before and after the review (no implementation file touched).
- `node --check src/server.mjs`, `node --check public/app.js`, `node --check src/projects-audit.mjs`,
  `node --check test/projects-audit.test.mjs`: **4/4 pass**.
- `node --test test/projects-audit.test.mjs`: **10 tests, 10 pass, 0 fail, 0 skipped** (112 ms).
- `npm test`: **1295 tests, 1295 pass, 0 fail, 0 cancelled, 0 skipped** (48.4 s); round 1 was 1289,
  the six new tests account for the delta.
- `node src/cli.mjs audit agent2mind`: **10 lanes, 6 ok, 1 stale, 3 not-routable**, verdicts match the
  endpoint snapshot below (codex/muse/agy/dsh/qwen/codebuddy ok; copilot stale; kimi/grok/opencode
  not-routable).
- Live probe on spare port 17517 with `A2M_FLEET_AUDIT=off` (never 7317/7417): two concurrent cold
  GETs 11.5 s, same `at`, both HTTP 200, 12 projects; warm 6 ms, same `at`; `?refresh=1` 10.4 s, new
  `at`; two concurrent refreshes 21.7 s, distinct `at`, both HTTP 200. `agent2mind` summary
  `6 ok / 1 stale / 3 not-routable`, `creditsAt: null` in the audit (no credit refresh).
- `grep -rn "fetchLaneAudit|projects/audit" public/ src/ test/`: only `public/app.js:341` (false),
  `:9658` (true), the URL at `:1653`, plus comments/route/helper declarations — no other refresh path.
- Inline cache probes: async compute failure still runs the queued refresh (`v2`, 2 calls); failed
  refresh leaves the last good value (`v1`) for a later cold `get()`; synchronous compute throw pins
  `flight` (N3); `flight.started > at` cannot be reached with a monotonic clock (N2).
- Karpathy rules: the fix is confined to the three round-1 items plus tests, comments explain the
  non-obvious queue/serialization choices, and each fix has a verifiable check (unit tests + probe).
  The speculative `flight.started > at` branch is the one rule-2 exception (N2).

## Areas not verified

- No browser session: pill colors, tooltips and the actual click→paint sequence were checked from
  source and generated HTML, not visually in light/dark themes.
- No automated HTTP-route test or app.js cell-rule test (N4); the live probe used an isolated spare
  port with the audit schedule off, not a production schedule.
- `flight.started > at` and the synchronous-throw case were exercised only with injected fake
  clocks/computes, not through the server.
- No external network, provider keys, live dispatch or write action was exercised; the "Rescan
  checked docs" POST was not actually applied (docs are out of scope).

## Verdict rationale

All three round-1 fixes are present and verified: ordinary `load(true)` calls no longer force an
audit, an explicit refresh during a cold fetch is queued and painted last, and concurrent server
requests now coalesce into one computation. The endpoint shape, cache TTL, filter, CLI parity and
tests remain green. The four findings are notes with bounded, display-only impact, so **accept**.
