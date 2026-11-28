# Independent review — projects lane health (codebuddy/hy3)

- Base: `a2ca240` · Head: `8394018` (combined diff includes lead's generated-data removal at `8394018`)
- Brief: `tasks/agent-muse-projects-lane-health.md`
- Verdict: **accept** — no blocking findings. Four findings below: two should-fix, two notes.

The combined diff touches 5 files (+186/-2): `src/server.mjs`, `src/projects-audit.mjs` (new),
`test/projects-audit.test.mjs` (new), `public/app.js`, `public/style.css`. No implementation file was
modified by this review.

## Findings

### S1 (should-fix) — `?refresh=1` is sent after every `load(true)`, not just Rescan

`public/app.js:338` calls `fetchLaneAudit(!!refresh)` inside `load()`. `load(true)` is used at 25+
call sites for ordinary post-action state reloads (e.g. the agent assign/apply flow at
`public/app.js:10363`), not only the `#rescan` button path (`archRefreshState` at `:9258`). Each such
call sends `?refresh=1`, which unconditionally bypasses the 5-minute server cache at
`src/server.mjs:808` and re-runs all 12 project audits. Measured refresh cost: **10.46 s**; warm cache
hit: 6 ms. Scenario: an operator assigns an agent and the app calls `await load(true)`; although lane
health did not change, the server spends ~10 s re-auditing all 12 projects. Narrow the refresh flag
to the actual Rescan action, or have `fetchLaneAudit` reuse the still-fresh `S.laneAudit` snapshot.

### S2 (should-fix) — in-flight dedup drops a Rescan refresh requested during the cold audit

`public/app.js:1636` returns the existing `laneAuditFlight` promise whenever a fetch is in progress,
ignoring the `refresh` argument. The initial cold audit takes **11.5 s** (measured), so there is a wide
window where clicking Rescan calls `fetchLaneAudit(true)` but no `?refresh=1` request is ever sent.
`load(true)` has already replaced `S`, so when the old in-flight response lands, `paintLaneCells()`
paints pre-rescan verdicts; they remain until a later `load(true)` or the next client reload for up to
the 5-minute TTL. Let an explicit refresh supersede/coalesce into a new request rather than joining
the pending non-refresh one.

### N1 (note) — no server-side in-flight coalescing; concurrent cold requests duplicate all audits

`src/server.mjs:806-823` has a TTL cache but no in-flight promise (contrast `refreshInFlight` in
`refreshState` at `:136`). Two simultaneous cold `GET /api/projects/audit` calls both ran the full
12-project audit loop: **16.2 s** total, two different `at` values, last writer winning the cache.
Three concurrent `?refresh=1` calls took **24.7 s** (single refresh: 10.5 s). This is wasted local
work rather than a user-visible stall: a sibling `/api/version` issued during a cold audit answered
in **45 ms**, so the event loop is not blocked. Coalescing concurrent cold fills would be cheap.

### N2 (note) — no automated coverage of the route/cache and the app.js cell rule

`test/projects-audit.test.mjs` covers the four pure-helper acceptance cases, but not the route's
auth inheritance, TTL/`?refresh=1`, error entries, or the hand-copied `laneHealthRule` in
`public/app.js:1607`. Those were verified here by manual server probes and side-by-side reading;
a future change to the server handler or the app.js copy could regress silently.

## Checks performed

- `git diff a2ca240 8394018`: 5 files, +186/-2; combined diff inspected including the lead's
  generated-data removal. No implementation files edited by this review.
- `node --check src/server.mjs`, `node --check public/app.js`, `node --check src/projects-audit.mjs`,
  `node --check test/projects-audit.test.mjs`: 4/4 pass.
- `node --test test/projects-audit.test.mjs`: **4 tests, 4 pass, 0 fail** (info findings dropped;
  missing report tolerated; failed audit → `{ error }`; ok/warn/bad with zero counts omitted).
- `npm test`: **1289 tests, 1289 pass, 0 fail, 0 skipped** (55.6 s).
- `node src/cli.mjs audit agent2mind`: after the local capabilities snapshot was generated,
  **10 lanes, 6 ok, 1 stale, 3 not-routable**. Per-lane verdicts match the endpoint exactly
  (codex/muse/agy/dsh/qwen/codebuddy ok; kimi/grok/opencode not-routable; copilot stale). The first
  CLI run before any server boot had no agent evidence and reported 10 not-routable — the parity
  check depends on both readers using the same capabilities snapshot, which they did here.
- Manual endpoint probe on spare port 17517 (`A2M_FLEET_AUDIT=off`, no 7317/7417): cold
  **11.55 s**, 12 projects, `agent2mind` summary `6 ok / 1 stale / 3 not-routable`; warm
  **6 ms** with identical `at`; `?refresh=1` **10.46 s** with a new `at`; project count 12.
  `creditsAt: null` and `credits not checked` confirm no credit refresh was triggered.
- Concurrency probes on ports 17518/17519: sibling request 45 ms during an audit; two concurrent
  cold requests 16.2 s with different `at`; three concurrent refreshes 24.7 s, all HTTP 200.
- Auth/same-origin: the new route sits at `src/server.mjs:806`, after the single `authorized(req,
  url)` gate at `:411`, and inherits the handler-wide `cache-control: no-store`,
  `x-frame-options: SAMEORIGIN` and `referrer-policy: no-referrer`. No earlier `/api/projects/*`
  route swallows `/api/projects/audit` (grep of all route checks in order).
- Cache: `PROJECTS_AUDIT_TTL_MS` = 5 min at `src/server.mjs:106`; `?refresh=1` bypass verified
  above. Filter `!project.fleet.lanes.length` matches `scheduleTick` at
  `src/audit-schedule.mjs:157`; `runFleetAudit` is called with no `refreshCredits` and no `deps`.
- Escaping: `esc()` at `public/app.js:251` maps `& < > " '`; all dynamic strings in
  `laneCellInner` (`entry.error`, `S.laneAuditError`, joined tooltip details, cell text) and
  `data-lane-cell` go through it, so finding detail cannot break out of the `title` attribute.
  No `innerHTML` sink receives raw audit data.
- Theme tokens: `.lane-health` pills at `public/style.css:580-583` use
  `--status-{completed,waiting,failed}-{fg,bg,border}`, all defined for the dark theme (`:18-20`)
  and light theme (`:75-77`) plus the alternate theme overrides (`:171-179`, `:276-284`).
- Cell-rule parity: `laneHealthRule` (`public/app.js:1607-1615`) and `laneHealthCell`
  (`src/projects-audit.mjs:26-35`) use identical ok/stale/notRoutable counts, zero-part omission,
  `—` fallback and bad > warn > ok precedence.

## Areas not verified

- No browser session: pill appearance and multi-line tooltip rendering were checked from CSS token
  definitions and generated HTML, not visually in light and dark themes.
- No automated test exercises the HTTP route, cache/refresh, per-project `{ error }` rendering, or
  the app.js copy of the cell rule (see N2); the manual probe used an isolated port and
  `A2M_FLEET_AUDIT=off`, not a production audit schedule.
- The first CLI audit was taken before the capabilities snapshot existed; the stated parity is for
  the post-snapshot state only.
- No live dispatch, provider-key, or external network calls; audit verdicts come from local caches
  and registry snapshots.
- No write action was exercised — the feature is display-only and out of scope for changes.

## Verdict rationale

The endpoint shape, helper contracts, filter semantics, escaping, theming, cache TTL, auth handling
and CLI parity all match the brief, and all tests pass. The four findings are performance/refresh
plumbing issues with concrete scenarios but no incorrect verdict is displayed through the normal
single-tab flow and no event-loop stall was measured, so none is blocking. **Accept.**
