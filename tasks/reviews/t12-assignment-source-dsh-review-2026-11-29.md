# Independent review: T12-assignment-source (claude `caf5585` vs base `bac6d5a`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `t12-assignment-source`
- **Base:** `bac6d5a`
- **Head:** `caf5585` (`fix(apply): T12 - fleet.json is the assignment source; Apply keeps unlisted lanes, drops only explicit removals`)
- **Brief:** `tasks/T12-assignment-source.task.json` (added on the branch)
- **Verdict:** **REJECT** — one blocking finding (**B1**): the branch's recorded orchestrator exception is invalid/ineffective under the live delegation policy. `node src/cli.mjs assign` returns `delegate` (to qwen), and if the exception path is forced it returns `blocked` because `limits.minutes: 60` exceeds the policy maximum of 30. The **implementation** passes every acceptance item, the focused tests, `npm test`, and the brief's plan step; the reject is about the authorization record, not the code.
- Read-only review. Only the two report files were written. No implementation file touched; no server on 7317/7417; no external network.

## What the change does

`fleet.json` becomes the assignment source for `Apply`:

1. `mergeFleet` (`src/strategy.mjs:381`) keeps every lane already in `fleet.json` that the generated fleet does not list, unless the project records it in `projects[name].removed`; kept lanes are copied verbatim except `ready`/`dispatchable`, which are refreshed from the scan. `policy.maxConcurrent` is recomputed from the final merged lane set.
2. `assignProjectAgents` (`src/projects.mjs:8`) records `remove` in `projects[name].removed` and clears the id on `assign`. `loadStrategy` (`src/strategy.mjs:86-93`) forgets a removal whose lane is already gone from `fleet.json` (in memory only).
3. `buildPlan` passes the final merged lanes to `laneBlock` so the project `CLAUDE.md`/`AGENTS.md` table lists the file's lanes, and passes `fleet.policy.maxConcurrent`/`maxConcurrentCeiling` (`src/strategy.mjs:619-632`).
4. The Projects tab's pending rule (`public/app.js:1908-1928`) is "pending Apply" only for lanes to add or removals still in `fleet.json`.

## Scope and diff

- `git diff --stat bac6d5a caf5585` = **7 files, +157/−14**: `public/app.js` (+9/−3), `src/projects.mjs` (+5), `src/strategy.mjs` (+51/−9), new `tasks/T12-assignment-source.task.json` (+30), `test/projects.test.mjs` (+11), new `test/strategy-removed.test.mjs` (+28), `test/strategy.test.mjs` (+37).
- Every changed path is in the brief's `Files:` allowlist. `docs/prd/2026-11-27-autonomous-loop.md` is listed but unchanged (the PRD still says T12 is unfixed — S2).
- `git diff --check bac6d5a caf5585` clean. `node --check` passes on `public/app.js`, `src/projects.mjs`, `src/strategy.mjs`. `package.json`/lockfiles unchanged; no new dependency and no secret in the diff. There is no formatting churn outside the changed hunks.

## Brief verification

| Brief acceptance item | Result | Evidence |
|---|---|---|
| `mergeFleet` keeps existing lanes the strategy does not list, unchanged, unless in `projects[name].removed` | **pass** | `src/strategy.mjs:420-429`; new test `test/strategy.test.mjs:376-409` keeps all 10 lanes, preserves `qwen`'s pin/flags/`verifiedAt`, refreshes `kimi` `ready:false`, and drops exactly `removed:['grok','copilot']`. |
| `assignProjectAgents`: remove adds to `removed`; assign takes it out | **pass** | `src/projects.mjs:37-48`; new test `test/projects.test.mjs:78-88` (`remove` → `removed:['codex']`, assign → `undefined`). |
| `loadStrategy` drops removed entries whose lane is already gone (in memory) | **pass** | `src/strategy.mjs:86-93`; new test `test/strategy-removed.test.mjs:14-27` keeps `['codex']` while `fleetAgents` has codex, drops it when empty, and asserts `data/strategy.json` still has the original `['codex','grok']`. |
| `buildPlan` table from final merged lanes; `maxConcurrent` from final lanes | **pass** | `src/strategy.mjs:619`, `:628-632`; new test builds a table with all 10 ids and `maxConcurrent 9`; my in-memory `buildPlan` reproduction (below) gives 10 lanes, 10 table rows, `maxConcurrent 7`. |
| Projects tab shows pending only for additions or unapplied removals | **pass** | `public/app.js:1912-1918`; normal UI flows verified below (N3 records the hand-edited edge). |
| Regression: strategy lists only opencode, fleet has 10 lanes → plan keeps 10 and table lists 10 | **pass** | New test plus my reproduction: 10 lanes, 10 rows in both docs. |
| `npm test` green | **pass** | `1..1345`, 1345 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo, exit 0 (19.5 s). Focused T12 files: 28/28. `node --test test/strategy.test.mjs test/projects.test.mjs`: 27/27. |

## Lead checks

1. **`mergeFleet` field refresh.** Kept lanes are `clean(prev)` (legacy `dispatches` dropped) with only `ready` and `dispatchable` overwritten from the scan (`src/strategy.mjs:424-428`). Model, flags, provider/providerFallback/providerModels, effort, fallbackModels, capabilities, generalist, caveats and `verifiedAt`/`verified` are kept — correct: the scan is not verification evidence (`src/capacity.mjs:333` computes freshness live from the pin vs the live model). `usedHere` is also frozen (N2). Listed lanes are still rebuilt from the strategy (N1); that is pre-existing and outside the brief's "unlisted" promise.
2. **Removal flow end to end.** `assignProjectAgents` remove records `removed` and filters `agents` (`src/projects.mjs:40-45`); `buildPlan` passes `cfg.removed` to `mergeFleet` (`src/strategy.mjs:619`) which drops the lane; `loadStrategy` filters `removed` against the scan's `fleetAgents` (`src/strategy.mjs:86-93`); `assign` for the same id deletes the record (`src/projects.mjs:47`); the UI's `/api/apply` saves `S.strategy` and then rescans (`public/app.js:10793-10798`), so the in-memory filtered copy is what the next save persists. My in-memory plan with `removed:['grok','copilot']` dropped both: **8 lanes, 8 table rows, maxConcurrent 6**.
3. **Listed lanes still get strategy settings.** Confirmed with the real data: agent2mind `opencode` goes `lane: "review" → "API & integration"`, gains `provider: "opencode-go"`, `providerFallback`, `providerModels`, `fallbackModels`, `usedHere: true`, and `effort: null`; its model/flags stay. `src/strategy.mjs:413-416` also deletes `provider*` from a listed lane when the strategy has none. The brief only promises unlisted lanes are unchanged, so T12 does not have to stop this; N1 recommends a follow-up if "fleet.json is the assignment source" should apply to every field.
4. **Projects tab pending rule.** For the normal flows it is correct: remove (agents without the id, `removed` has it, fleet still has it) shows the fleet minus that id as "strategy · pending Apply"; after Apply the rescan no longer lists the lane and the removal is gone, so the tab shows "project fleet"; an add shows fleet + the new id. N3 records the hand-edited/API-only inconsistency.
5. **Global `laneBlock(s)` unchanged.** The global call has no `ids` and no `lanes`, so `none` stays false, `global` stays true and the roster row path is unchanged (`src/strategy.mjs:450-461`); `test/strategy.test.mjs:334` still covers it and `npm test` is green.
6. **No `fleet.json` written by tests outside tmp.** `git status` stays clean; the worktree's `docs/agents/fleet.json` mtime is 02:28:08, before the test run, and `npm test` finished at ~02:30; the new test uses `mkdtempSync` + `AGENT2MIND_DATA`/`AGENT2MIND_STATE` (`test/strategy-removed.test.mjs:6-13`) and only writes inside `TMP`. The plan run is read-only.

## Reproductions

Read-only, from this worktree, with the branch's real 10-lane `docs/agents/fleet.json`:

- **Keep unlisted lanes + table + limit** (fake strategy lists only `opencode`, `policy.maxConcurrent:null`): `buildPlan` → fleet **10 lanes**, `opencode,codex,muse,agy,dsh,kimi,grok,qwen,codebuddy,copilot`; `CLAUDE.md`/`AGENTS.md` tables **10 rows**; `policy.maxConcurrent` **7** (7 ready lanes). Matches the lead's result.
- **Explicit removal**: `removed:['grok','copilot']` → fleet **8 lanes**, 8 table rows, `maxConcurrent 6`.
- **Lane-table writer divergence**: `S.laneBlock(strategy, ['opencode'], {overrides})` (what `src/cli.mjs:850` and `src/scaffold.mjs:311` use) = **1 row**; `S.laneBlock(strategy, ['opencode'], {lanes: fleet.lanes})` (buildPlan) = **10 rows** → S1.
- **Delegation gate**: `node src/cli.mjs assign agent2mind --task tasks/T12-assignment-source.task.json --no-record --json` → `decision: "delegate"`, selected `qwen`; with a temp copy adding `"reservedForOrchestrator": true` → `decision: "blocked"`, `reasons` include `limits.minutes: 60 exceeds the policy maximum of 30`, exit 4 → B1.
- **`node src/cli.mjs plan`** (brief verify): exit 0, **3 files would change** (bedool `fleet.json`, `CLAUDE.md`, `AGENTS.md`). I inspected those: bedool's 6 lane objects are byte-identical before/after and the policy is unchanged; the doc diff is only row order (strategy order → fleet order) and the generated date. One-time cosmetic churn, not a lane change.

## Findings

### B1 (blocking) — the recorded orchestrator exception does not authorize the direct implementation

**File:** `tasks/T12-assignment-source.task.json:18` (top-level `limits`), `:26` (exception `limits`); the `reservedForOrchestrator` flag is missing.

**Concrete scenario.** The brief says the work is an orchestrator exception because config writers/cross-cutting changes are reserved (`orchestratorException.reason`), and the task lists config writers (`src/strategy.mjs`, `public/app.js`) in `Files:`. The backend gate does not see that reservation: the task has no `"reservedForOrchestrator": true`, and `taskType:"core"` has ready, capable lanes, so `node src/cli.mjs assign agent2mind --task tasks/T12-assignment-source.task.json --no-record --json` returns `decision: "delegate"` and selects `qwen` (exit 0) — the exception is never evaluated. Force the exception path with `"reservedForOrchestrator": true` (temp copy) and it returns `decision: "blocked"` (exit 4) with `limits.minutes: 60 exceeds the policy maximum of 30`, because the live `data/strategy.json` has `policy.delegation.maxDirectExecutionMinutes = 30` (`DELEGATION_DEFAULTS` is also 30, `src/delegation.mjs:28`); `validateException` rejects any exception over the policy maximum (`src/delegation.mjs:351`). So the branch neither routes the gate to `orchestrator-exception` nor produces a valid exception record; the direct implementation of config-writing code was not authorized by the gate the repo says applies (`AGENTS.md` orchestrator contract: `node src/cli.mjs assign` applies the gate and records the decision).

**Fix.** Add `"reservedForOrchestrator": true` to the task and set `limits.minutes` to 30 (or lower) in both places; re-run the gate and record the `orchestrator-exception` decision. The code diff itself needs no change.

### S1 (should-fix) — only `buildPlan` changed; the bootstrap/policy lane-table writers still shrink the table from the strategy

**File:** `src/scaffold.mjs:311` (`bootstrapPlan`), `src/cli.mjs:850` (`policy` command).

**Concrete scenario.** After T12's Apply writes the 10-row table, `node src/cli.mjs policy agent2mind --yes` (or `bootstrap` via `bootstrapApply`, `src/scaffold.mjs:317-325`) calls `laneBlock(strategy, cfg.agents, {overrides: cfg.lanes})` — the old strategy path — and replaces the 10-row block with the **1-row** opencode block (demonstrated above). `fleet.json` stays 10 lanes, so only the documentation regresses, but the generated table stops matching the file. `src/scaffold.mjs`/`src/cli.mjs` are outside the brief's `Files:` allowlist, so this is a follow-up task rather than a defect of this diff. The fix is to read the project's `fleet.json` lanes and pass `lanes` in those two callers, as `buildPlan` now does.

### S2 (should-fix) — the "do not run Apply" direction and the PRD T12 row still describe the bug as open

**File:** `AGENTS.md:71-76`; `docs/prd/2026-11-27-autonomous-loop.md:117`.

**Concrete scenario.** `AGENTS.md` still says: "Do not run Apply ... until PRD task T12 is fixed: it rebuilds each project's `fleet.json` ... and would drop nine lanes", and the known-gap paragraph still says the generated lane tables disagree with `fleet.json` (PRD T12). The PRD T12 row still says "Until fixed, Apply would rebuild agent2mind's `fleet.json` with 1 lane instead of 10" and does not record the fix. Both are false after this branch; the first tells the operator not to deploy the fix. `AGENTS.md` is outside the brief's `Files:` allowlist and the PRD is listed but unchanged, so this is a lead-owned follow-up when accepting T12.

### N1 (note) — a lane the strategy *does* list is still rebuilt from strategy settings, and provider fields can be deleted

**File:** `src/strategy.mjs:389-418` (the `generated.lanes.map` merge); provider deletion at `:413-416`.

**Concrete scenario.** With agent2mind listing only `opencode`, the opencode lane's `lane` changes `"review" → "API & integration"`, `effort` becomes `null`, and `provider`/`providerFallback`/`providerModels`/`fallbackModels`/`usedHere` are added. If the saved lane had a provider/fallback pin and the strategy has none, lines 413-416 delete the pin. The brief only requires unlisted lanes to be unchanged and the new test asserts exactly that, so T12 need not stop this; a follow-up should merge listed lanes field-by-field (or treat `fleet.json` as the source for provider/fallback too) if the "fleet.json is the assignment source" rule is meant to cover every lane.

### N2 (note) — `usedHere` is frozen for kept lanes

**File:** `src/strategy.mjs:424-428`.

**Concrete scenario.** `usedHere` is scan-derived history (`fleetJson` sets it for listed lanes from `scan.projects[].agentsUsed`), but the kept-lane branch does not refresh it. An unlisted lane dispatched after the last Apply stays `usedHere: false` forever, so `src/capabilities.mjs:107` and the orchestrator's "give assigned lanes with `usedHere: false` bounded work" rule keep under-reporting its use. Low impact (history, not permission), and refreshing it is a one-line addition next to `ready`/`dispatchable`; the brief's "unchanged" makes the freeze defensible.

### N3 (note) — pending-rule and merge precedence disagree for a hand-edited strategy

**File:** `public/app.js:1912-1918`; `src/strategy.mjs:423`.

**Concrete scenario.** If a project config contains the same id in both `agents` and `removed` (hand-edit or a direct `/api/strategy` POST; no UI button produces it), the Projects tab removes it from `shownAgents` and labels the row "strategy · pending Apply", while `mergeFleet` keeps it because `listed.has(prev.agent)` short-circuits the drop (`src/strategy.mjs:423`). Also, `removed` without an `agents` array shows no pending even though Apply would drop the lane. Normal UI flows (assign clears `removed`; remove clears `agents`) are consistent, so this is a note only.

## Karpathy guidelines (AGENTS.md "Current direction" rule 10)

1. **Think before coding.** The change names the data-loss path in comments (`src/strategy.mjs:377-381`, `:425`) and the assumptions are in the brief; no silent widening of scope.
2. **Simplicity first.** No new dependency or abstraction: one options object on `mergeFleet`, one optional `lanes` argument on `laneBlock`, a 4-line `removed` record in `projects.mjs`, and a 6-line pending rule. The regression is one small test per behavior.
3. **Surgical changes.** Only the three source/UI files and their tests, plus the brief. No adjacent refactor or formatting churn. The PRD is listed but untouched (S2), which the brief permits.
4. **Goal-driven execution with a verify step.** Each acceptance item has a test or a reproduction; `npm test` is 1345/1345; the plan step exits 0. The gap is process, not code: the recorded exception was not validated (B1).

## Checks performed

- `git diff bac6d5a caf5585` read in full; `--stat`/`--name-status`; `git diff --check` clean; every path checked against the brief's `Files:` allowlist.
- `node --check` on all three changed JS files.
- `node --test test/strategy.test.mjs test/projects.test.mjs` → 27 pass; adding `test/strategy-removed.test.mjs` → 28 pass; 0 fail.
- `npm test` → 1,345 tests, 1,345 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo, exit 0 (19.5 s).
- `node src/cli.mjs plan` → exit 0, 3 files (bedool); inspected the three changes: lane objects and policy unchanged, doc change is row order/date.
- In-memory `buildPlan` reproduction with the branch's 10-lane fleet: keep → 10 lanes/10 rows/max 7; remove grok+copilot → 8 lanes/8 rows/max 6.
- `loadStrategy`/`assignProjectAgents` removal round-trip: covered by the new tests and read from the diff; `assign` after remove clears `removed`.
- `laneBlock` global path and the no-lane path: code read plus existing tests at `test/strategy.test.mjs:328,334`.
- Projects tab pending rule read (`public/app.js:1908-1928`); normal add/remove/apply flows traced; N3 edge recorded.
- Delegation gate: `assign --no-record --json` on the task (read-only) → `delegate`/qwen; forced `reservedForOrchestrator` → `blocked` (`limits.minutes` 60 > 30, exit 4). No assignment/coordination record was written (`--no-record`).
- No `fleet.json` written outside tmp: `git status` clean; worktree `docs/agents/fleet.json` mtime 02:28:08 (pre-test); new test uses `mkdtemp` + `AGENT2MIND_DATA`/`AGENT2MIND_STATE`.
- No server started on 7317/7417; no external network; all tests/probes local.

## Unverified

- The Projects tab was not exercised in a live browser (servers on 7317/7417 are out of scope); `renderProjects` was reviewed statically and the state transitions traced from the server routes.
- The real `Apply` was not run (read-only review). The 10-lane retention, removal and table results come from unit tests plus an in-memory `buildPlan` against the branch's `fleet.json`; no project file was written.
- The exact exception decision the orchestrator recorded before the handoff is not in `~/.config/agent2mind/assignments.jsonl` (no `T12-assignment-source` record), so B1 is reproduced from the branch's task JSON and the live policy, not from an original gate transcript.
- The lane-table churn across all projects was not exhaustively diffed; only the three files the plan reports (bedool) were inspected.
