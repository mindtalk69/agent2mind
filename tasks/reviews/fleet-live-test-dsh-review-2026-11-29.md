# Independent review — Fleet live Test button (T32 UI, muse `2d12b87` vs base `ae42d1b`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `fleet-live-test` (T32 UI)
- **Base:** `ae42d1b` — `brief: Fleet live Test button (T32 UI, muse)`
- **Head:** `2d12b87` — `agent(muse): agent/muse/fleet-live-test` (one commit on `ae42d1b`)
- **Brief:** `tasks/agent-muse-fleet-live-test.md` (committed on main) and `AGENTS.md` "Current direction" rule 10 (`.agents/skills/karpathy-guidelines/SKILL.md`)
- **Verdict:** **ACCEPT** — no blocking finding. One should-fix (S1: the Fleet-card acceptance test does not bind the card's data source) and three notes (N1–N3). `npm test` is **1512/1512**.

Read-only review. Only this report and its verdict JSON were written; no implementation file was touched, no server was started (so nothing on 7317/7417), no external network was used, and no live prompt was sent to any agent. Mutation checks ran on throwaway copies under `/tmp` (removed afterwards).

## Diff and scope

`git diff --stat ae42d1b 2d12b87` = **2 files, +306/−9**. `--numstat`: `public/app.js` +27/−9, `test/fleet-live-test.test.mjs` +279/−0. Both files are in the brief's `Files:` allowlist; `src/`, `public/index.html` and `public/style.css` are untouched. `git diff --check` is clean, and there is no new dependency, lockfile change, secret, or unrelated formatting. The only file outside `public/app.js` is the new test file the brief explicitly names, so the lead-reported gate scope escalation is a false positive, not a scope violation. The branch is a single commit; the reviewed range is exactly the change.

## Brief item verification

| Brief item | Result | Evidence |
| --- | --- | --- |
| 1. Verify modal has a `data-verify-live` "Live test" button next to "Re-run checks" | **pass** | `public/app.js:10430` adds `<button ... data-verify-live="<esc id>">Live test</button>` before the existing Re-run button; test `the modal offers Live test only to agents with a run template` asserts `>Live test<` and the no-template case. |
| 1a. `confirm()` once with the prescribed text; cancel does nothing | **pass** | `public/app.js:10443` runs before `++VERIFY_GEN` and before the `fetch` at `:10450`; a false confirm `return`s with no DOM change and no request. Test `cancelling the confirm sends nothing and leaves the modal alone` asserts 0 fetches and untouched HTML; `M3` below removes the line and 2 tests fail. |
| 1b. Live loading state "Sending one prompt... (up to 2 minutes)" | **pass** | `public/app.js:10436` via `verifyLoading(live)`; `verifyLoading(true)` is asserted by `verifyLoading names the live send and its two-minute bound`; the default stays the static text. |
| 1c. POST `{"live":true}`, JSON content type, same fetch pattern | **pass** | `public/app.js:10450`: `body: live ? '{"live":true}' : '{}'` and `headers: { 'content-type': 'application/json' }`; the server reads it as `(await body(req))?.live === true` (`src/server.mjs:1214`). Test asserts `fetchCalls[0][1].body === '{"live":true}'`; `M2` (space before `true`) fails it. |
| 1c. `VERIFY_GEN` stale-response guard kept on both paths | **pass** | `public/app.js:10454` (after parse, before `r.ok`/render) and `:10459` (catch); the source-count test requires at least 2; the overlapping-run test drops the stale first response. `M6` (remove both) fails 2 tests. |
| 1c. `load(true)` after a pass only | **pass** | `public/app.js:10457`: `if (live && ... live check status === 'pass') load(true)`. The pass test asserts `[[true]]`; the fail test asserts no load; `M4` (delete the line) fails the pass test. |
| 1d. Refactor `openVerify(id, { live = false } = {})`, not duplicated | **pass** | One function, `public/app.js:10440`; the static and live paths share the same fetch/parse/guard/error code. |
| 2. Fleet card "Test" button only for a non-empty `runTemplate` | **pass, test gap S1** | `public/app.js:757` uses `canLiveTest(a)`; `canLiveTest` at `:10400-10402` requires `Array.isArray(...) && length`. The card iterates `S.scan.agents` (`:694`), and scan yields `runTemplate` (`src/scan.mjs:563`, template at `:549`), so the card object is the scan agent and does carry the field. See S1: the test does not lock that data source. |
| 2a. No Test button for branch agents | **pass for current data; N1 edge case** | Probe of `scan.scanAgents()` in this checkout: all **13/13** registered agents have `runTemplate: null` and `dispatchVia: 'branch'`, so `canLiveTest` is false for every one; the synthetic template agent is true. The modal is also gated by `hasRunTemplate` (`:10403-10405`). N1 covers a branch agent whose registry entry carries a manual `headless.run`. |
| 2b. Title and reused classes | **pass** | Card button uses `class="btn ghost mini"` and `title="Run the live headless test (sends one short prompt)"` (`:757`); loading reuses `scan-loading`/`spinner`. |
| 3. Live check row shows the escaped `output` snippet under the detail | **pass** | `verifyCheckRow` at `public/app.js:10392-10395` appends `<pre class="verify-cmd">${esc(c.output)}</pre>` only for a non-empty output. The test feeds `<script>alert(1)</script>` and asserts the raw string is absent and the escaped form is present after the detail; `M1` (drop `esc`) fails it. `verify-cmd` is the existing output style (`public/style.css:924`). |
| 4. Static footer still says "no files were written"; live footer says one prompt was sent | **pass** | `public/app.js:10430`: `isLiveVerifyResult(d) ? 'one prompt was sent; the result is recorded for dispatch' : 'read-only verification; no files were written'`. Both directions are tested; `M8` (revert the live string) fails 2 tests. The static footer wording is unchanged. |
| Acceptance test file covers the card, exact body, footer, escaping, stale guard | **pass for all but the card data source** | `node --test test/fleet-live-test.test.mjs` = **14/14**. The card assertion is source-text only and does not prove the enclosing map; see S1. |
| `node --check public/app.js`; `npm test` green | **pass** | Syntax OK; full suite **1512/1512**, 0 fail/cancelled/skipped/todo (27.6 s, Node v22.23.3). |
| 5. Report: dashboard on a spare port, describe the button, do not click Live test | **not verifiable from the branch** | The branch/commit contains only the two files; there is no implementer report text. No dashboard was started for this review (read-only), and no live prompt was sent. See "Unverified". |

## Lead-note checks

| Lead concern | Finding |
| --- | --- |
| Is the Fleet card object `a` the scan agent (which carries `runTemplate`) or a merged/derived object? | **It is the scan agent.** `renderFleet` maps `S.scan.agents` (`public/app.js:694`); `/api/state` returns the raw `scan` from `buildState` (`src/server.mjs:249`), built by `refreshState` from `scanAllAsync()` (`:156-158`); `agentEntries` yields `runTemplate: template` (`src/scan.mjs:563`) with `template = runTemplate(def)` (`:549`). `S.strategy.agents` is only used for model/flags (`:693`). So the button can show in production; the concern is a test-coverage gap, S1, not a production bug. |
| `confirm()` before any live POST | Yes, `public/app.js:10443` before `:10450`; cancel returns before any state change or fetch. Test + M3. |
| Body exactly `{"live":true}` | Yes, `public/app.js:10450`; server parses `live === true` (`src/server.mjs:1214`). Test + M2. |
| `VERIFY_GEN` guard on both paths | Yes, `:10454` and `:10459`; test + M6. |
| `load(true)` after pass only | Yes, `:10457`, gated on the live check `status === 'pass'`; pass/fail tests + M4. |
| Output snippet escaped | Yes, `:10394` with `esc` (escapes `& < > " '`); test + M1. |
| No Live test for branch agents | Checkout registry: all 13 agents are branch agents with `runTemplate: null`, so `canLiveTest` is false for each. The modal gate is `hasRunTemplate`. See N1 for the manual-registry edge case. |
| Static Verify unchanged | `openVerify(id)` defaults to `live: false`: body `'{}'`, no confirm, `verifyLoading(false)` renders the old static strings, no `load` call; the static footer text is retained. Test `a static run keeps the old contract: {} body, no confirm, no refresh`. |
| Do not click Live test against a real agent | Not done. All live-path tests stub `fetch`; the mutation runs used copies; no real agent was invoked. |

## Mutation evidence (throwaway copies, no repo edit)

| Mutation | Result | What it proves |
| --- | --- | --- |
| Baseline | 14/14 pass | The new suite is green. |
| M1: remove `esc()` around `c.output` | 13 pass / 1 fail | The escaping test bites. |
| M2: body `{"live": true}` (space) | 13 / 1 | The exact-body test bites. |
| M3: delete the `confirm()` line | 12 / 2 | The confirm-before-POST/cancel tests bite. |
| M4: delete the `load(true)` call | 13 / 1 | The pass-refresh test bites. |
| M5: `canLiveTest` always true | 11 / 3 | The runTemplate gate tests bite. |
| M6: remove both `VERIFY_GEN` guards | 12 / 2 | The stale-response tests bite. |
| M7: `hasRunTemplate` always true | 12 / 2 | The modal no-template test bites. |
| M8: revert the live footer text | 12 / 2 | The live-footer test bites. |
| M9: `renderFleet` maps `S.strategy.agents` instead of `S.scan.agents` | **14/14 pass** | **S1:** the card test does not bind the data source; a derived-object regression would ship green. |

## Findings

### S1 (should-fix) — the Fleet-card acceptance test does not bind the card to the scan agents

**File:** `test/fleet-live-test.test.mjs:262-268`

The card test (`the Fleet card renders a Test button only for run-template agents`) locates the `<div class="card-actions">` source line and checks that the line contains `canLiveTest(a) ?`, the `data-verify-live` attribute, the title and the label. It never asserts that the enclosing `S.scan.agents.map((a) => ...)` at `public/app.js:694` is what supplies `a`. `canLiveTest` is unit-tested separately, but that only proves the predicate, not that the rendered card receives an object with `runTemplate`.

**Concrete scenario:** I changed only `renderFleet`'s loop from `S.scan.agents.map` to `S.strategy.agents.map` (a derived strategy list that carries model/flags, not `runTemplate`) in a throwaway copy and ran the suite: **14/14 still pass**. In production that change would make `canLiveTest(a)` false for every card, so the Test button would never render — the exact "if derived, the button may never show" regression the lead asked about. The shipped code is correct (it uses the scan agents), and the lead's concern is a test-strength gap, not a production defect.

**Suggested fix:** assert the enclosing expression as well (e.g. require `S.scan.agents.map((a) =>` before the card-actions line, or extract a small pure `fleetCardActions(a)`/`canLiveTest` path that the test can call with a real scan-shaped object), so the test fails when the card is fed a derived list.

### N1 (note) — the gate is `runTemplate` only; a branch agent with a manual `headless.run` would still get Test

**Files:** `public/app.js:10401` (gate) and `src/scan.mjs:563` (runTemplate is set unconditionally)

`canLiveTest` returns true for any non-empty `runTemplate` array. `scan.mjs` computes `template = runTemplate(def)` before it decides `dispatchVia`, and yields it for every agent; it does not null it for agents that have a dispatcher branch. The new comment at `public/app.js:10397-10399` says "agents with a dispatcher branch carry no run template", but that is a data convention, not something the scan enforces.

**Concrete scenario:** a registry entry for a branch agent that also carries `headless: { run: ['codex', 'exec'] }` (the shape `test/run-template.test.mjs:119` installs for codex) yields `dispatchVia: 'branch'` **and** `runTemplate: ['codex','exec']` from `scanAgents()`. The Fleet card then shows Test; clicking it confirms and POSTs live, and `verifyAgent` runs the run template directly rather than the dispatcher branch, sending a real prompt to an agent the brief says should have no Live test. In this checkout's data this is not reachable: all **13/13** registered agents have `runTemplate: null` and `dispatchVia: 'branch'`, and the scan-register path strips `run` (`src/server.mjs:1179`), so this is a latent edge case, not a shipped defect. The brief's literal acceptance condition ("only when `runTemplate` is a non-empty array") is met.

**Suggested fix if the invariant is meant to be hard:** also require `a.dispatchVia !== 'branch'` in `canLiveTest` (or null `runTemplate` in `scan.mjs` for branch agents, matching `strategy.mjs:312`), and add a test for the branch-with-template case.

### N2 (note) — the modal body still shows the static-only sentence on a live result

**File:** `public/app.js:10428`

The modal body still renders the pre-existing line `Static checks do not send a prompt; run a tiny live task before calling a model verified.` on every result, including a live run whose footer correctly says "one prompt was sent; the result is recorded for dispatch". The brief's item 4 named the modal footer, and the implementation changed the footer correctly, so this is a UX wording note rather than a brief miss. It matters because the two lines now give contradictory next-step advice on a live pass.

**Suggested fix:** make the body line conditional on `isLiveVerifyResult(d)` as the footer already is (e.g. "one live prompt was sent; the result is recorded for dispatch" or omit the "run a tiny live task" clause).

### N3 (note) — the footer is keyed on the presence of a `live` check, not on the request mode

**File:** `public/app.js:10407` (`isLiveVerifyResult`), used at `:10430`

`isLiveVerifyResult(d)` is true whenever the response contains a check with `id: 'live'`, and the server includes that check for any live request — even one that never sends a prompt because no run template is configured (`src/verify.mjs:124-125` returns `fail('live', ..., 'no run template is configured')`). The footer then says "one prompt was sent; the result is recorded for dispatch" although no prompt was sent. The shipped UI cannot reach this: both the Fleet Test button and the modal Live test button are gated on `runTemplate`/`hasRunTemplate`, so a no-template agent never issues a live request from the UI. It is reachable through the API directly (or by calling `openVerify(id, { live: true })` from the console).

**Suggested fix:** base the footer on the sent request (e.g. pass a `liveRequested` flag into `verifyModal`, or check the live check's `output`/detail) rather than only on the check id, or have the server omit the `live` check when it did not run a command.

## Checks performed

- `git diff ae42d1b 2d12b87` in full plus `--stat`, `--numstat`, `--name-status`, `--check`, and the one-commit range: only `public/app.js` (M) and `test/fleet-live-test.test.mjs` (A); both brief-sanctioned; no `src/`, `index.html`, `style.css`, dependency or secret.
- `node --check public/app.js` → OK; `node --check test/fleet-live-test.test.mjs` → OK.
- `node --test test/fleet-live-test.test.mjs` → **14 tests, 14 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**.
- `npm test` → **1512 tests, 1512 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, 27.6 s (Node v22.23.3). This reproduces the implementer's 1512/1512.
- Card data-source trace: `public/app.js:694` (`S.scan.agents.map`), `src/server.mjs:249` (`value = { scan, ... }`) and `:156-158` (`refreshState` → `scanAllAsync`), `src/scan.mjs:549/563` (`template`/`runTemplate`). Read-only probe of `scan.scanAgents()`: 13 agents, all `runTemplate: null` / `dispatchVia: 'branch'`; synthetic `['kilocode','run','--auto']` gives `canLiveTest === true`.
- Confirm/body/guard/refresh trace at `public/app.js:10440-10464`; server live routing at `src/server.mjs:1211-1235`, live check at `src/verify.mjs:124-146`, recording at `:1234`.
- Escaping trace: `esc` at `public/app.js:251`; output at `:10394`; the test's `<script>` case.
- Static path: `openVerify(id)` defaults `live = false`; body `'{}'`, `verifyLoading(false)` and the static footer are unchanged; test `a static run keeps the old contract`.
- Mutation suite M1–M9 on `/tmp` copies (table above); M1–M8 fail the relevant tests, M9 exposes S1.
- `git status` after the test run showed no modified implementation files; the suite did not change the worktree.
- AGENTS.md rule 10 review: the production diff is 27 lines in one file, reuses `openVerify`/`verifyLoading`, adds no dependency or configuration, and changes no unrelated code; the test file is 279 lines but is the acceptance-test deliverable the brief asked for (extracting the real helpers because `app.js` is a classic script). The only self-inflicted complexity is the custom `extractAppFn` parser in the test; it follows the existing `notices-view` / `geo-map-observed` `new Function` pattern and does not affect production. S1 is the one place a test does not bite; N1–N3 are edge notes.

## Unverified

- **Implementer's dashboard-on-spare-port report.** The branch is only the two files; the brief's report item (start a dashboard on a spare port, describe the button, say the Live test was not clicked) is not in the commit and was not supplied to this review. No dashboard was started here (read-only), so this procedural acceptance item is unverified.
- **Real browser rendering.** The Fleet card, modal footer, output `<pre>` and `confirm()` dialog were verified from source and the extracted-helper tests, not observed in a browser or with a real `window.confirm`.
- **A live prompt against a real agent.** Deliberately not run (it sends a real prompt). `verifyAgentLive` / `runLiveCommand` (`src/server.mjs:215-230`, `src/verify.mjs:118-122`) were read, not executed.
- **A real template agent in the shipped environment.** No agent in this checkout's registry has a `runTemplate`, so the positive Test-button path is exercised only with synthetic scan data (the test harness and my probe); the live UI path with an actual template agent was not observed.
- **Gate-push.** Not run; the lead reports a known false positive for the new test file, and direct `git diff --name-status` confirms the file is in the brief's `Files:` list.
- **Full-suite flakiness.** `npm test` was run once (1512/1512) plus the focused file (14/14); no repeated-run stress test.

## Verdict rationale

The production diff does every brief item: the Fleet card gets a Test button gated on the scan agent's non-empty `runTemplate`; the modal gets a Live test button; both enter the same `openVerify` with a `confirm()` before any POST, the exact `{"live":true}` body, the two `VERIFY_GEN` guards, the "Sending one prompt..." loading state, a pass-only `load(true)`, and the live/static footer split; the live check's output is escaped under its detail. Static Verify is unchanged, no branch agent in this checkout's data gets a button, no implementation file outside the brief is touched, and the full suite is 1512/1512. The one should-fix (S1) is test strength rather than a production defect: the card test would stay green if the card were fed a derived object without `runTemplate`, which is exactly the failure mode the lead flagged. N1 is a latent branch-with-manual-template edge case, N2/N3 are wording/API-only edge notes. With no blocking finding, the verdict is **accept**.
