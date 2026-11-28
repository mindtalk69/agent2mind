# Independent review: async scan (PRD T13)

Date: 2026-11-28 · Base: `34fdd2937cd07fa682fed97f3db64bfe0d9aad95` · Head: `c4b8514`
Type: review (read-only) · Reviewer: CodeBuddy (`hy3`) · Branch under review: `agent/codex/async-scan`

Scope: `git diff 34fdd29 c4b8514` — `src/scan.mjs`, `src/capacity.mjs`, `src/activity.mjs`,
`src/server.mjs`, `test/scan-async.test.mjs`. Brief: `tasks/agent-codex-async-scan.md`.
Direction: `AGENTS.md:17-69` ("Current direction", rule 10) and
`.agents/skills/karpathy-guidelines/SKILL.md`. No implementation file was changed by this review.

**Verdict: accept.** The diff meets every literal acceptance criterion: async parity with the sync
scan, bounded concurrency, no `shell: true`, unchanged argv/timeouts, one scan for two overlapping
`?refresh=1` requests, a responsive cheap route during a slow refresh, and a green suite. The lead's
four checkpoints are addressed below. One should-fix remains: an explicit `?refresh=1` returns the
last snapshot instead of awaiting the fresh scan, which makes the dashboard's Refresh action report
success while showing stale data. The brief's SWR wording is what led to this reading, so this is a
spec/dashboard-semantics decision for the orchestrator, not a rejected implementation.

---

## Should-fix findings

### S1 — Explicit `?refresh=1` answers with the stale snapshot; the dashboard Refresh reports success on old data
- Evidence: `src/server.mjs:146-153` — `state()` calls `refreshState()` for `refresh === true` but
  returns `cache.value || pending`, so an existing snapshot wins and the refresh runs in the
  background. `test/scan-async.test.mjs:180-182` pins this behaviour
  (`'refresh returns last snapshot'`). `public/app.js:331-336` renders whatever `/api/state` returns;
  `public/app.js:9075-9084` logs "State refreshed" and toasts "state refreshed" immediately after
  that call. `src/server.mjs:479-483` also feeds this stale `st.capabilities` to
  `REGISTRY.manual(..., 'fleet refresh')`.
- Scenario: cache was built 5 s ago; an operator clicks **Refresh state** after an external config
  change, or reloads the page and hits Refresh. `GET /api/state?refresh=1` returns the 5 s-old state
  and starts a background scan; the UI renders the old values and shows a success toast. Because
  `public/app.js:10821` is the only `load(false)` call (there is no periodic `/api/state` poll), the
  fresh snapshot is not pulled into `S` afterwards — the user stays one scan behind until another
  action triggers a second load, and the fleet-registry manual re-check uses stale capabilities too.
- Note on the brief: `tasks/agent-codex-async-scan.md:32-34` explicitly asks for stale-while-revalidate
  and says only "first request with no snapshot may wait", so the implementer followed the written
  spec (and documented the choice in a test). The gap is that "explicit refresh" and "automatic
  cache expiry" were given the same SWR treatment. Simplest fix: await `pending` when `refresh` is
  true (keep SWR for the TTL path), then update the test at `test/scan-async.test.mjs:181` and the
  registry call. Orchestrator should decide whether to amend the brief instead.

---

## Notes

- **N1 — Live view moved from a 5 s liveScan to the 15 s state cache.** `src/server.mjs:265` now uses
  `(await state()).scan`; the old `liveScan()` (5 s TTL, synchronous `scanAll()`) was deleted in the
  same diff. `collectDispatchLive()` polls every 1 s while subscribed, so project/agent identities
  used for `listRuns()` and `readProcesses()` can now be up to ~15 s old, plus the duration of a
  background refresh that keeps returning the stale cache. This is the intended non-blocking
  tradeoff (the old 5 s `liveScan()` was itself a main-thread blocker), but the freshness change
  is not called out in the commit.
- **N2 — `execFile` ignores the `stdio` option, so stderr is still buffered.**
  `src/scan.mjs:130` passes `stdio: ['ignore', 'pipe', 'ignore']` to the promisified `execFile`,
  mirroring the sync `execFileSync` call at `src/scan.mjs:111`. Node 22's `execFile` hard-codes
  `stdio: ['pipe','pipe','pipe']`; a child writing >1 MB to stderr fails with
  `ERR_CHILD_PROCESS_STDIO_MAXBUFFER` in the async path while the sync path succeeds. Result is a
  fall back to the last-good model list (`src/scan.mjs:132`), not a crash. Low probability, but the
  intended "ignore stderr" property is not actually achieved.
- **N3 — No before/after timing report in the diff.** The brief's acceptance criterion
  (`tasks/agent-codex-async-scan.md:47-48`) asks for measured cold `/api/roles` before/after numbers
  from a spare port. `test/scan-async.test.mjs:173-176` asserts `< 200 ms` with a 2 s injected
  runner on an ephemeral port, but the commit contains no doc/report with actual values. Verdict
  here relies on that assertion, not on a recorded measurement.
- **N4 — Concurrency is bounded per scan, not globally.** `src/scan.mjs:541-549` caps a single
  `scanAllAsync()` at four children. Many routes call `scanAllAsync()` directly (e.g.
  `src/server.mjs:557,560,695,713,747,751,768,810,841,879,893,936,950,980,1026,1041`), so N
  concurrent route requests can still start 4N children. Acceptable for the brief's wording
  ("bounded concurrency" of an async scan), but worth noting if the machine is under load.
- **N5 — `updateClaudeMd` can be swallowed by an in-flight refresh.** `src/server.mjs:134-145`
  shares one `refreshInFlight`, so a request with `updateClaudeMd: true` joining a refresh started
  with `false` gets a plan built without the update. No current caller passes `true` to `state()`
  (grep finds only `state()` / `state({refresh})`); `/api/plan` and `/api/apply` call
  `S.buildPlan(..., {updateClaudeMd})` directly. Theoretical only.
- **N6 — Karpathy rule 1 (surface assumptions) is mostly respected.** The concurrency queue, the
  cache re-read before write, the `targetCache` guard and the `AsyncLocalStorage` ps scope are all
  explained in comments; the one unstated assumption is the explicit-refresh semantics in S1.
  Rule 3 (surgical) holds: no unrelated cleanup, and `scanAll()`/`cli.mjs` output is untouched.

---

## Lead checkpoints (explicit answers)

1. **Explicit `?refresh=1` returning the cached snapshot** — confirmed (`src/server.mjs:150`,
   test at `test/scan-async.test.mjs:181`). Filed as S1; no race, a deliberate SWR choice.
2. **Live view on the 15 s state cache instead of the old 5 s liveScan** — confirmed
   (`src/server.mjs:265`, `LIVE_SCAN`/`liveScan()` removed). Filed as N1.
3. **Race when two refreshes overlap** — no defect found. `refreshInFlight` at
   `src/server.mjs:133-145` is set synchronously before the first `await`, so two concurrent
   `?refresh=1` requests share one promise; `finally` clears it on success and failure, and
   `refreshInFlight.catch()` prevents an unhandled rejection while warm readers keep the last good
   snapshot. The `targetCache` guard at `src/server.mjs:159,203` also prevents a late build from
   overwriting a cache that a write route invalidated. The test asserts exactly one `orca` probe
   for two simultaneous refreshes (`test/scan-async.test.mjs:179-187`).
4. **Capabilities snapshot still written** — confirmed at `src/server.mjs:198-199`, inside
   `buildState()`; `safeRefreshCapabilities()` (`:223-225`) now routes through the shared refresh
   but still reaches that write. The 60 s timer remains (`:1412`).

---

## Checks performed

- `git diff --stat 34fdd29 c4b8514`: 5 files, 428 insertions, 129 deletions; only the brief's
  allowlist. `git show --stat c4b8514` confirms no report/doc file in the commit.
- `node --check` on `src/scan.mjs`, `src/capacity.mjs`, `src/activity.mjs`, `src/server.mjs`:
  **4/4 OK**.
- `node --test test/scan-async.test.mjs`: **5 tests, 5 pass, 0 fail** (4.83 s), including the
  injected 2 s slow-runner server test that checks `< 200 ms` cold `/api/roles`, one shared refresh
  for two `?refresh=1` calls, and sync/async field parity.
- `npm test`: **1013 tests, 1013 pass, 0 fail, 0 skipped** (44.8 s), exit 0. No lint script is
  defined in `package.json`.
- Static comparison of `scanAll()` vs `scanAllAsync()` fields (`scanHeader`, `orca`, `agents`,
  `coordinators`, `projects`, `excluded`) and of `cliModels`/`cliModelsAsync`, `projectActivity`/
  `projectActivityAsync`, `buildCapacity` under `withProcessSnapshotAsync`; argv arrays, 4000/5000/
  3000 ms timeouts and last-good-cache fallbacks match.
- `grep` over the diff and the changed files: no `shell: true`; the only `shell` mentions are test
  assertions that it is `undefined`.
- Node 22.23.3 probe confirming `execFile` buffers stderr despite `stdio: ['ignore','pipe','ignore']`
  (N2).

## Areas not verified

- No standalone before/after `/api/roles` timing measurement was run outside the committed test;
  the test's `< 200 ms` assertion is the only timing evidence (N3). No server was bound to 7317 or
  7417, and no external network call was made.
- The test injects fake child processes; real `--help`/`--version`/`models` CLIs, real `ps` output
  and real git failure modes were not exercised. No browser UI verification of the Refresh button
  was performed (S1 is a static trace through `public/app.js`).
- Cross-process races on `cli-models.json` (server plus CLI writing concurrently) and a
  multi-route stress test that would realise N4 were not run under the read-only constraint.
- The `updateClaudeMd` joining case (N5) has no production caller, so it was not exercised.
- Only the five changed files and directly referenced call sites were reviewed; the rest of the
  1431-line `src/server.mjs` and unrelated test files were inspected only where the diff touched
  them.
