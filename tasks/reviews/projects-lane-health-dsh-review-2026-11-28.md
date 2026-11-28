# Independent review: lane health on the Projects tab (projects-lane-health)

- Task: `projects-lane-health`
- Branch: `agent/muse/projects-lane-health`, base `a2ca240`, head `8394018`
  (`889b12c` muse implementation, `8394018` lead cleanup of generated data)
- Brief: `tasks/agent-muse-projects-lane-health.md` (committed on main)
- Guidance: `AGENTS.md` "Current direction" rule 10 (karpathy-guidelines), read in full
- Reviewer: `dsh/deepseek-flash`, 2026-11-28
- Verdict: **accept** — no blocking finding. The brief's five implementation files and
  acceptance behavior are present; two should-fix performance issues and four notes remain.

## What was reviewed

`git diff --stat a2ca240 8394018` is 5 files, +186/−2: `public/app.js`, `public/style.css`,
`src/projects-audit.mjs` (new), `src/server.mjs`, `test/projects-audit.test.mjs` (new). Every
changed file is in the brief's `Files:` allowlist. `git diff a2ca240 8394018 -- data/` is empty,
as are the diffs for `src/audit-schedule.mjs`, `src/fleet-audit.mjs`, `package.json` and
`package-lock.json`; no dependency, secret or adjacent implementation change is present.

Muse's commit `889b12c` also committed 13 generated `data/fleet-audit*` files. The lead removed
them in `8394018` (13 files, 528 deletions), so the combined diff is clean. The branch has no
muse implementation report (the run was killed); the lead notes and this review supply the manual
endpoint evidence.

The code was read with its surrounding context: the route block in `src/server.mjs:806-824`, the
global `authorized` gate and response headers at `src/server.mjs:405-421`, the neighbouring
`/api/projects/...` GET routes, `runFleetAudit`/`scheduleTick` in `src/audit-schedule.mjs`, the
Projects renderer and lane cells in `public/app.js:1603-1653,1691-1703`, the `.tag`/`.gap` pattern
in `public/style.css`, `esc` at `public/app.js:251`, and the real fleet files under
`/home/orca/projects/`.

## Lead-note verification

| Lead note | Result | Evidence |
|---|---|---|
| Muse was killed before writing a report | confirmed | `889b12c` contains only code plus generated data; no review/report file. Lead notes and this review carry the manual evidence. |
| Generated `data/fleet-audit*` files were removed | pass | `889b12c` added 13 generated files; `8394018` deleted them; `git diff a2ca240 8394018 -- data/` is empty. |
| `npm test` 1289/1289 | pass | Reproduced exactly: 1289 tests, 1289 pass, 0 fail, 0 skipped (19.2 s). Targeted file: 4 pass, 0 fail, 0 skipped (168 ms). |
| Endpoint returns 12 projects; agent2mind 6 ok / 1 stale / 3 not-routable, same as CLI | pass | Spare-port harness (external fetch blocked): 12 projects; agent2mind 10 lanes with exactly `6 ok · 1 stale · 3 blocked`; all 10 per-lane verdicts matched `node src/cli.mjs audit agent2mind --json` (0 mismatches). |
| Auth / same-origin handling of neighbouring `/api/projects` routes | pass | Route sits after the global `authorized()` gate (`src/server.mjs:412-415`); unauthenticated request returned 401, token-authenticated request returned 200. It inherits the global `cache-control: no-store`, `x-frame-options: SAMEORIGIN`, `referrer-policy: no-referrer` headers. |
| 5-minute cache and `?refresh=1` | pass | Code uses `PROJECTS_AUDIT_TTL_MS = 5 * 60e3` (`src/server.mjs:106,808`). Measured warm request 4 ms with a byte-identical body and identical `at`; `?refresh=1` took 8.4 s and returned a new `at`. |
| 12 audits on a cold cache — latency and concurrency | measured; see S1/N1 | Cold request 6.4 s; `?refresh=1` 8.4 s; two concurrent `?refresh=1` requests took 11.6 s and 11.5 s (both 200), i.e. both ran the whole loop. |
| Tooltip text is escaped — no HTML injection | pass | `esc()` is applied to the per-project error, the joined non-ok lane details, the summary text and the `data-lane-cell` attribute (`public/app.js:1619,1620,1629,1630,1696`). `laneHealthRule` returns only fixed `ok|warn|bad` classes. No raw verdict/finding/detail interpolation. |
| Dark/light pill colors use tokens | pass | `.lane-health` uses `--surface-raised`, `--line`, `--text-secondary` and the `--status-{completed,waiting,failed}-*` tokens; every token is defined in the default dark, light and the preset theme blocks. |
| app.js copy of the cell rule matches `laneHealthCell` | pass (with N4) | `laneHealthRule` (`public/app.js:1607-1616`) has the same zero-omission, `ok/stale/blocked` labels and bad > warn > ok precedence as `laneHealthCell` (`src/projects-audit.mjs:26-35`); only concatenation vs template literals differs. The helper is tested; the app copy is not. |

## Checks performed (observed output)

1. Scope: `git diff --name-status a2ca240 8394018` → 5 files, all in the brief's allowlist;
   out-of-scope implementation and dependency diffs empty; `data/` diff 0 lines.
2. `node --check src/server.mjs && node --check public/app.js` → pass.
3. `node --test test/projects-audit.test.mjs` → 4 tests, 4 pass, 0 fail, 0 skipped.
   The tests cover: info findings dropped and `{code,severity,detail}` kept; a failed
   `projectAuditEntry` result mapped to `{error}` (including the empty-error fallback); a
   missing/null report tolerated; `laneHealthCell` `ok/warn/bad` and zero-part omission.
4. `npm test` → 1289 tests, 1289 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo (19.2 s).
5. `node src/cli.mjs audit agent2mind --json` → exit 0, 10 lanes,
   `{lanes:10, ok:6, stale:1, notRoutable:3}`; per-lane verdicts listed below.
6. Endpoint harness on a spare loopback port (not 7317/7417), `A2M_FLEET_AUDIT=off`,
   `A2M_ASSESSMENTS=off`, `A2M_GEO_REFRESH=off`, `A2M_CAPABILITY_REGISTRY=off`, and a preload
   that rejects every non-loopback `fetch`:
   - unauthenticated `GET /api/projects/audit` → **401**;
   - cold authenticated request → **200**, **6.4 s**, **12** project entries;
   - immediate second request → **4 ms**, identical body and `at` (cache hit);
   - `?refresh=1` → **8.4 s**, new `at`, still 12 projects;
   - two concurrent `?refresh=1` → **11.6 s** and **11.5 s**, wall **11.6 s**, both 200
     (no coalescing; see S1);
   - the server log shows `openrouter models: external network disabled in review`; the preload
     blocked the server's own non-loopback `fetch` (child commands were local `git`/`orca` calls
     and the `agy` listing was stubbed).
7. Endpoint filter/shape: 16 projects scanned, 12 with `fleet.lanes`; the four without lanes
   are omitted from the payload (the client renders `—` for them). Payload is
   `{ok:true, at, projects:{name:{summary, lanes}}}`; a failed audit maps to `{error}`.
8. Endpoint vs CLI parity: in the same temp data/state environment, agent2mind endpoint and CLI
   both give 10 lanes and 6 ok / 1 stale / 3 not-routable, with **0** verdict mismatches:
   `codex|core implementation=ok, muse|UI & frontend=ok, agy|UI & frontend=ok,
   dsh|review & second opinion=ok, kimi|review=not-routable, grok|review=not-routable,
   opencode|review=not-routable, qwen|core implementation=ok,
   codebuddy|review & second opinion=ok, copilot|core implementation=stale`.
9. Auth placement: the handler is inside the same top-level `try` after `authorized()`
   (`src/server.mjs:412`), so it gets the same token/loopback gate as the adjacent
   `/context`, `/activity` and `/fleet` GETs; no route-local bypass was introduced.
10. Tooltip/HTML: `esc()` at `public/app.js:251` escapes `& < > " '`; every dynamic value in
    `laneCellInner` is either inside `esc(...)` or a fixed class. The `data-lane-cell` value is
    escaped too. A finding detail containing `"`/`<`/`&` cannot break the attribute or inject
    markup.
11. CSS: all 12 tokens used by `.lane-health` are declared in the dark, light and preset theme
    blocks; the pill follows the existing `.tag` pattern and adds no raw colors.
12. Styling/layout: the new `<th>` and row cell are both inserted after `agents`; the table keeps
    9 columns in header and body. `#projects` already has a narrow-screen scroll container, so
    the extra column does not require a layout change.
13. No new runtime dependency, no secret-like value, no provider/fleet write in the diff. The
    review itself edited no implementation file; `git status` was clean before writing this report.

## Findings

### S1 (should-fix) — concurrent cache misses run the 12-audit loop twice

File: `src/server.mjs:806` (cache check at `:808`, loop at `:813-820`)

The endpoint has a 5-minute cache but no in-flight promise. Two requests that both miss (cold
cache) or both bypass (`?refresh=1`) execute the complete scan and 12 sequential
`runFleetAudit` calls independently. Measured with the harness: one `?refresh=1` = 8.4 s; two
concurrent `?refresh=1` = 11.6 s and 11.5 s with a 11.6 s wall, both 200. The same happens when
two dashboard tabs open together on a cold cache, or when an initial load and a Rescan overlap.

Concrete scenario: open the dashboard in two tabs after a restart (or click Rescan in one tab
while the other is loading). Both requests pass the `!projectsAuditCache.value` check and run
all 12 audits; the mostly synchronous audit work occupies the Node event loop and delays other
API requests. The second response also overwrites the cache last-writer-wins.

Suggested fix: keep a module-level `projectsAuditFlight` promise. Non-refresh callers share it;
a `refresh=1` caller that arrives during a run waits for it and then triggers exactly one new
pass (or sets a `rerun` flag). A small test that fires two requests at once and asserts one
audit burst would lock this in.

### S2 (should-fix) — generic `load(true)` forces an uncached audit for unrelated actions

File: `public/app.js:338` (`fetchLaneAudit(!!refresh)`)

The brief names the existing Rescan action as the refresh trigger, but the implementation reuses
the generic `load(refresh)` flag, which is `true` for many unrelated actions. Examples:
lane Apply at `public/app.js:10363`, add-agent at `:9829`, docs Apply at `:9633`, provider bind
at `:10444`/`:10449`, remove-agent at `:10471`; there are 27 `load(true)` call sites in the
file. Each of those now sends `?refresh=1` and runs a full 12-project audit (measured 8.4 s),
bypassing the 5-minute cache even though only the lane table changed.

Concrete scenario: the operator clicks Apply for a lane pin; `load(true)` refreshes `/api/state`
correctly, but also spends ~8 s re-auditing every project on the endpoint. With several actions
this becomes repeated load that the brief did not ask for.

Suggested fix: pass a dedicated audit-refresh flag (or call `fetchLaneAudit(true)` only from
`archRefreshState`/the Rescan handler) and keep ordinary action reloads on the cached
`/api/projects/audit` path. This also removes most of the concurrency exposure in S1.

### N1 (note) — a cold cache runs 12 audits sequentially on the request path

File: `src/server.mjs:813` (loop at `:813-820`)

The first request after a restart or after the 5-minute expiry runs one `scanAllAsync` and 12
sequential `runFleetAudit` calls. Measured cold: 6.4 s; refresh: 8.4 s; 16 projects scanned, 12
with lanes. The client does not block the table (fetch after render, cells preset to `…`), and
the 5-minute cache is the brief's mitigation, so this is not a reject reason. The event loop is
nevertheless mostly busy for those seconds, so other dashboard requests can be delayed.
Optional improvement: warm the cache off the request path or yield between projects.

### N2 (note) — a refresh requested during a non-refresh fetch is dropped

File: `public/app.js:1636` (`if (laneAuditFlight) return laneAuditFlight;`)

`fetchLaneAudit(true)` returns the existing in-flight promise regardless of its `refresh`
argument. If the initial `load(false)` audit fetch is still running when the user clicks Rescan,
the Rescan's `fetchLaneAudit(true)` never sends `?refresh=1`; the table keeps the pre-Rescan audit
until the next `load()` or the 5-minute TTL. Narrow and self-correcting, but it is a concrete way
the "Rescan with `?refresh=1`" behavior can be missed.

Suggested fix: when `refresh` is true and a flight exists, chain a follow-up refresh (or set a
`laneAuditRerun` flag consumed in `finally`).

### N3 (note) — only the pure helpers are tested; the endpoint itself is not

File: `test/projects-audit.test.mjs:1`

The four tests import `src/projects-audit.mjs` only. They do not exercise the route's auth gate,
the `fleet.lanes` filter, the 5-minute cache, `?refresh=1`, the `{error}` mapping through
`projectAuditEntry`, or the response shape. The brief allowed a manual `curl` run instead of a
route test, and the lead's check plus this review reproduced the endpoint; a future server
regression would not fail CI. Not blocking for this brief, but a server-spawning route test (or
at least a handler-level test with injected `scanAllAsync`/`runFleetAudit`) would be stronger.

### N4 (note) — the app's copy of the cell rule is not tested against `laneHealthCell`

File: `public/app.js:1607`

The brief explicitly allows `public/app.js` to keep its own five-line rule because `public/`
cannot import `src/`. `laneHealthRule` is currently identical in behavior, but only
`laneHealthCell` is tested. A later change to zero omission or class precedence in
`src/projects-audit.mjs` can leave the app copy behind with a green test suite. This is a
maintenance note, not a merge blocker; a small fixture/parity test or a generated shared snippet
would remove the drift risk.

## Areas not verified

- Visual browser rendering of the pills, including light/dark contrast. The tokens are declared
  in every theme, but the page was not loaded in a browser.
- No server on 7317/7417 (constraint). The endpoint was exercised on a spare loopback port with a
  preload that rejects the server's non-loopback `fetch`; child CLI processes were not
  network-sandboxed, though the commands used were local and the `agy` listing was stubbed.
- No real provider-credit refresh or provider-key operation (constraint; `runFleetAudit` reads the
  cache only).
- The route has no automated test (N3); auth, cache, refresh, filter and shape were verified by
  the manual harness above, not by `npm test`.
- The app-side `laneHealthRule` is not exercised by a test (N4).
- Muse produced no implementation report (run killed). The manual endpoint evidence comes from the
  lead notes plus this review, not from a branch artifact.

## Karpathy guidelines (AGENTS.md rule 10)

The change is surgical: five files, all in the brief's allowlist, no adjacent refactor, no new
dependency, and the existing `esc`, render/paint and `.tag` token patterns are reused. The helper
split keeps the pure mapping testable while the server route stays thin. The extra
`projectAuditEntry` helper is a small, justified simplification of the failed-audit mapping, not
speculative abstraction. S2 is the one place where the change does more than the brief asked
(uncached audits on unrelated actions), and S1/N1 are the cost of running the brief-mandated
12-audit pass on the request path. No implementation file was edited by this review.

## Verdict

**Accept.** No blocking finding: the brief's endpoint, filter, cache, UI column, tooltip and
styles are implemented, the helper tests pass, `npm test` is 1289/1289, and the endpoint
reproduces the CLI's 10 lanes and 6/1/3 verdicts. S1 and S2 should be fixed as follow-ups; N1-N4
are notes/implementation hardening.
