# Independent review: model-availability M1 (`9b7c052..a02de0f`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `model-availability` M1 (plan `tasks/model-availability.plan.json` r1; brief `tasks/agent-codex-model-availability.md`)
- **Branch:** `agent/codex/model-availability`
- **Base:** `9b7c052`
- **Head:** `a02de0f`
- **Verdict: ACCEPT** — the three-state change is correct on the dispatch-gate path. Unknown (`null`) never becomes eligible without a fresh, valid, model-matching lane verification; a published model list without the pinned model stays `false` even with a fresh verification; a not-ready / not-dispatchable agent stays `false`. The two findings below are notes, not gate failures.
- Read-only review: only these two report files were written; no implementation or test file was touched, no server was started, no listener on 7317/7417, no external network, and no provider key was read.

## Scope and diff

`git diff 9b7c052 a02de0f` is one commit (`a02de0f`, 6 files, +208/−39), all inside the brief's `Files:` allowlist:

| File | What changed |
|---|---|
| `src/capacity.mjs` | New `laneModelAvailability` (`:350-366`), next to `laneFreshness`. |
| `src/capabilities.mjs` | New `modelRowFromScan` / `findModelAvailabilityRow` (`:12-31`); three-state rows in `buildCapabilities` (`:232-240`); null rows accepted by `recommendFromCapabilities` only through the lane check (`:172-175`); `fleetProjects` carries `freshnessDays` (`:71`) and `verifiedAt` (`:85`). |
| `src/capability-registry.mjs` | `buildWorkerProfile` computes `modelAvailable` from the helper (`:148-150`); `buildSnapshot` passes the project freshness window (`:224`); facts hash includes `modelAvailable` (`:237`); check text updated (`:440-441`, `:501-502`). |
| `src/assessment.mjs` | `readProjectFleet` exposes `verifiedAt` and `freshnessDays` (`:371`, `:375`); `capabilitiesHash` keeps null rows (`:387-391`); `localEligibility` uses the helper and the "availability unknown" reason (`:419`, `:438-443`); `recommendFromCapabilities` receives `freshnessDays`/`now` (`:468`). |
| `src/cli.mjs` | `workplan` builds the row from the raw scan and uses the helper (`:532-543`). |
| `test/model-availability.test.mjs` | 8 new tests covering the helper, both copilot shapes, the listed-agent regression, freshness propagation and the hash. |

`git diff --check 9b7c052 a02de0f` is clean; no conflict markers; no dependency/lockfile change; no secret in the diff; `src/plan.mjs` and every other consumer outside the allowlist are untouched.

## Gate properties checked

**1. Unknown never passes without fresh verification.** `localEligibility` treats `available === null` as an ineligibility reason (`src/assessment.mjs:442`), so a no-list lane without a fresh verification cannot enter `shortlist`/`proposed`. `recommendFromCapabilities` skips a `null` row unless `laneModelAvailability(...).available === true` (`src/capabilities.mjs:172-175`), so the ranking cannot smuggle in an unverified lane. `plan.mjs` only rejects `modelAvailable === false`; that is the module's documented pre-change behaviour and is unchanged here. `catalogChecks`/`adviseWorkers` keep null as `unknown`/advisory, and the registry is not a dispatch gate.

**2. A published list without the pinned model stays false.** `modelRowFromScan` marks an advertised list's non-members `available: false` (`src/capabilities.mjs:19`); `findModelAvailabilityRow` returns `notAdvertised` for a pin absent from the snapshot rows when any advertised row carries `verified`/`available` (`:29`); `laneModelAvailability` returns `false` before it ever looks at the lane (`src/capacity.mjs:354-358`). Probe and the new regression both confirm that a lane pinned `c` over an agent advertising `['a','b']` is `false` and "model c is not available" even with a fresh verification.

**3. Not-ready / not-dispatchable stays false.** `modelRowFromScan` returns `notReady` before it can say `true` (`src/capabilities.mjs:17`), and `findModelAvailabilityRow` returns `notReady` for an absent pin on a not-ready agent (`:27`). `localEligibility` also has the independent `not ready` / `dispatcher has no branch` reasons (`src/assessment.mjs:428-430`). The new test covers both `ready:false` and `dispatchable:false` rows.

**4. Freshness edge cases.** `laneModelAvailability` requires `lane.model === model`, then rejects any `verification-*` code from `laneFreshness` (`src/capacity.mjs:359-363`). Probed at `now = 2026-11-30T12:00Z`: 1 day old → `true/lane-verified`; 20 days old, missing, `not-a-date`, `now + 1 day`, or a different lane model → `null/unknown`. The lane check passes `liveModel: model`, so pin/live drift does not decide availability — exactly the brief's spec.

**5. `fleet.policy.freshnessDays` reaches every caller.** Assessment: `readProjectFleet` → `localEligibility` → the helper and `recommendFromCapabilities` (`src/assessment.mjs:371,375,419,440,468`). Registry: `fleetProjects` → `buildSnapshot` → `buildWorkerProfile` (`src/capabilities.mjs:71`, `src/capability-registry.mjs:224`). CLI workplan: raw policy → the helper (`src/cli.mjs:533,543`). Recommend: the parameter is threaded into the null-row lane check (`src/capabilities.mjs:155,175`). A direct probe with a 20-day-old verification and `freshnessDays: 30` gives registry `modelAvailable: true` and a recommend row; the same data with the default 14 gives `null` and no recommend row. The new test proves the assessment path end-to-end through a temporary `fleet.json`.

**6. `findModelAvailabilityRow` with the pin absent from the rows.** Listed agent (`advertised: ['a','b']`, pin `c`, row `c` absent) → `{available:false, reason:'not advertised by this agent'}` because an advertised row carries `verified:true`. No-list agent (pin absent, or the placeholder row only) → `null`, then the lane check decides. This is the intended split and matches the spec.

**7. Hashes.** `capabilitiesHash` now keeps rows with `available !== false` and hashes `[id, available ?? null]` (`src/assessment.mjs:389-390`); `null -> true` and `null -> false` both change the hash. The registry facts hash includes `readiness.modelAvailable` (`src/capability-registry.mjs:237`); a true (fresh) vs null (stale at +20 days) snapshot produces different `factsHash`.

**8. No import cycle.** `capability-registry.mjs` now imports `capabilities.mjs` and `capacity.mjs`; `capabilities.mjs` imports `capacity.mjs`; neither imports back. Both modules plus `assessment.mjs` load cleanly even when the registry is imported first.

**9. Other consumers of `models[].available`.** Grepping `src/` and `public/` shows the only readers of capability model-row `available` are `recommendFromCapabilities` and `capabilitiesHash`; `plan.mjs` reads `worker.modelAvailable === false` and is unchanged. The dashboard/architecture code counts agent-level readiness, and the registry/JEV path uses `readiness.modelAvailable`; neither truthiness-tests the raw row. The `models[].available` null therefore does not silently flip any consumer.

## Findings

### N1 — note — a re-verification does not trigger a capability-registry refresh

**File:** `src/capability-registry.mjs:296` (and `:375-379`).

`lanesFingerprint` hashes `[project, agent, model, catalogModel, effort, flags, ready, dispatchable, enabled]` but not `verifiedAt`, and `tick` only refreshes on a fingerprint change or the daily `refreshMs`. Concrete scenario: the copilot lane is re-verified at 10:00; its `modelAvailable` in the registry should flip `null → true`, but the next scheduler ticks see the same fingerprint, so JEV and the capability drawer keep reading `canRunConfiguredModel: null` until the daily pass or the operator's manual refresh. This errs toward unknown/false and the dispatch assessment reads the live `fleet.json`, so it is not a safety hole; adding `verifiedAt` (and the freshness window) to the fingerprint would make the registry match the outcome more promptly. Reported as a note, not a gate failure.

### N2 — note — a latent `model: null` lane can be reported `lane-verified`

**File:** `src/capacity.mjs:359`.

The lane check is `lane && lane.model === model`, and a `null` model with a `null` lane pin satisfies it. `laneFreshness` then emits `live-unknown` (not a `verification-*` code), so a fresh `verifiedAt` yields `available: true`. No current caller can reach this: `localEligibility` handles "no model configured" first (`src/assessment.mjs:437`), `recommendFromCapabilities` skips `!m.id`, `buildWorkerProfile` guards `configured`, and `cli.mjs` guards `model`. It is a latent helper edge, not a current gate failure; requiring a non-null model in the lane branch would make the helper fail closed if a future caller drops one of those guards.

## Checks performed

- `git diff 9b7c052 a02de0f` reviewed in full; only the six allowlisted files; `git diff --check` clean; no conflict markers, no new dependency, no secret, `src/plan.mjs` untouched.
- `npm test` at head: **1564/1564 pass**, 0 fail, 0 cancelled, 0 skipped, 0 todo, exit 0 (~29 s).
- `node --test test/model-availability.test.mjs`: **8/8 pass**, exit 0.
- Base comparison: `git archive 9b7c052` extracted to `/tmp`, the head test file copied in, `node --test test/model-availability.test.mjs` → **7 of 8 fail** (only the listed-agent regression guard passes), confirming the new tests actually target the change.
- `node --check` on all five changed `src/` files and the new test file: pass.
- Helper probes at a fixed clock: advertised `true`/`advertised`; listed non-member `false`/`not-advertised`; not-ready `false`/`not-ready`; 1-day fresh lane `true`/`lane-verified`; 20-day, missing, invalid, future, and different-model lanes all `null`/`unknown`.
- Real-data probe: `data/capabilities.json` (copilot row `available: null`, reason `agent publishes no model list`) against this worktree's `docs/agents/fleet.json` copilot lane (`verifiedAt 2026-11-28`), at a snapshot-fresh clock: fresh → `localEligibility` eligible, proposed `copilot/mai-code-2`; missing / 2026-11-01 / 2026-12-10 / invalid `verifiedAt` → blocked with `model mai-code-2 availability unknown (the agent publishes no model list); re-verify the lane`.
- Build-level probes: `findModelAvailabilityRow` absent-pin listed agent → `false`; absent-pin no-list agent → `null` then lane check; raw-scan `modelRowFromScan` (the cli path) gives the same outcomes; `recommendFromCapabilities` includes a fresh no-list lane and excludes a 20-day-old one; `buildWorkerProfile`/`jevEvidence` show `true` while fresh and `null` when not; `factsHash` differs between those two snapshots.
- Freshness propagation probe: 20-day verification with `freshnessDays: 30` → recommend row + registry `true`; default 14 → no recommend row + registry `null`; `caps.projects[0].freshnessDays` is 30.
- Hash probe: mutating the copilot row from `null` to `false` and to `true` changes `capabilitiesHash` in both directions.
- Module-load probe: importing `capability-registry.mjs`, then `capabilities.mjs` and `assessment.mjs`, succeeds (no cycle/TDZ failure).
- Consumer grep: only `src/capabilities.mjs` and `src/assessment.mjs` read capability model-row `available`; `plan.mjs` uses `modelAvailable === false`; `public/` uses agent-level readiness counts, not row availability.
- `git status --porcelain` after the probes: only the two report files are added; the implementation tree is untouched.

## Unverified

- **`gate-push` accept 0.86** is the lead's reported figure; this session has no JEV/provider key and no external network, so it was not reproduced and is not treated as independent evidence.
- The live dashboard, the HTTP `/api/capabilities*` routes, and the registry scheduler were not started or observed (servers on 7317/7417 are out of scope). N1 is derived from reading `lanesFingerprint`/`tick`, not from a live refresh run.
- The `workplan` CLI path was exercised at the function level (`modelRowFromScan` + `laneModelAvailability` on a raw-scan-shaped agent), not end-to-end: `fleetFor` needs a live `getScan()` and a stored plan, which would run the machine scan; the surrounding `fleetFor` code is unchanged.
- `lane --reverify` was not run because it writes `fleet.json`; this is a read-only review. The lane verification used by the probes is the one already in `docs/agents/fleet.json`.
- No external model evidence, network lookup, or provider API was used; no provider key was read.
- Non-Linux clock/timezone behaviour was not exercised; all probes ran on the current host with ISO-8601 `verifiedAt` values.

## Karpathy guidelines check

1. **Think before coding.** The brief's three-state rule has one owner (`laneModelAvailability`) and the helper is small and directly testable.
2. **Simplicity first.** No new abstraction or dependency; the helper is ~17 lines and the two scan-row helpers are pure.
3. **Surgical changes.** Six allowlisted files; no adjacent refactor; `plan.mjs` deliberately untouched.
4. **Goal-driven execution.** The new test is red on base (7/8) and green at head; the head suite is green, and the freshness/hash edge cases were probed directly.
