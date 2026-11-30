# Independent review: model-availability M1 (M2/M3)

- Verdict: **accept**
- Reviewer: `codebuddy/hy3`
- Base: `9b7c052`; head: `a02de0f` (branch `agent/codex/model-availability`)
- Brief: `tasks/agent-codex-model-availability.md`; plan: `tasks/model-availability.plan.json` r1
- Impact: high (dispatch gate path). Review was read-only; only this report and its verdict JSON were written.

## Summary

The diff makes model availability genuinely three-state and threads a fresh lane verification through every gate
caller without letting "unknown" turn into "available". No blocking or should-fix issue found. The three notes below
are observations, not regressions introduced by this change.

The core safety property holds: `laneModelAvailability` (src/capacity.mjs:350) only upgrades a `null` model row to
`true` when `lane.model === model` and `laneFreshness` reports no `verification-*` code. Because `liveModel: model` is
passed, pin/live drift cannot accidentally satisfy the check; the only codes that can remain are exactly the
verification codes, so a missing, invalid, future-dated or stale `verifiedAt` never resolves to `true`.

## Findings

### N1 (note) — `plan.mjs` still treats null as non-blocking, but this change does not newly open that path

- File: `src/plan.mjs:402` — `if (worker.modelAvailable === false) return false;`
- Scenario: a no-list agent (copilot) with no fresh lane verification is considered by `workerEligible` for a routine
  task; the gate does not refuse it on model availability because the value is `null`, not `false`.
- Why this is not a finding against the diff: before the change, CLI `fleetFor` computed `modelAvailable` from
  `(agent.models || []).find((row) => row.id === model)`. Real scan agents carry `models` as an array of **strings**
  (`src/scan.mjs:547`), so that lookup always returned `undefined` and `modelAvailable` was already `null` for every
  worker. The new `modelRowFromScan` lookup now returns `false` for agents that advertise a list without the pin
  (a tightening) and `true` only on fresh verification; the no-list/unverified case stays `null`. The registry
  snapshot's `false → null` change is advisory only (`src/capability-registry.mjs:10` states nothing in the registry
  changes a lane or dispatch). High-impact tasks are separately protected by `laneFreshness(...).stale` at
  `src/plan.mjs:400` and by the required JEV assessment. No new path for unknown availability was introduced.

### N2 (note) — latent null-equals-null branch in the helper, unreachable from all current callers

- File: `src/capacity.mjs:359` — `if (lane && lane.model === model) {`
- Scenario: calling `laneModelAvailability({ lane: { model: null, verifiedAt: <fresh> }, model: null })` returns
  `{ available: true, source: 'lane-verified' }`, because `null === null` passes the guard and `laneFreshness` emits
  only `live-unknown` (not a `verification-*` code). Verified by direct probe.
- Not reachable today: `localEligibility` routes a null model to the "no model configured" branch before the helper
  (src/assessment.mjs:437); `recommendFromCapabilities` skips rows without `m.id`; `buildWorkerProfile` only calls
  the helper when `configured` is truthy; CLI `workplan` only calls it when `modelRow` exists. The brief prescribes
  this exact guard, so this is noted for robustness only, not a defect of r1.

### N3 (note) — the unknown reason does not distinguish stale/invalid/future verification

- File: `src/assessment.mjs:442`
- Scenario: a no-list agent whose lane verification is 20 days old, future-dated or malformed is ineligible with
  "model X availability unknown (the agent publishes no model list); re-verify the lane", the same reason used when
  `verifiedAt` is absent. The gate decision is correct (all stay ineligible); the operator just has to inspect the
  lane to learn which verification problem applies. This reason string is explicitly specified by the brief.

### N4 (note) — strategy-bound models still count as advertised for a no-list agent

- File: `src/capabilities.mjs:233` — `advertisedList = [...new Set([...(a.advertised || a.models || []), ...boundModels])]`
- Scenario: an agent with `advertised: []` but a `strategy.agents[id].providerModels` binding for the pin gets an
  `available: true` model row without any lane verification. This is pre-existing behavior (the old row used the same
  `advertisedList` via `verified`), and a strategy binding is an explicit declaration rather than an unknown state;
  unchanged by this diff.

## Checks performed

- `git diff 9b7c052 a02de0f`: 6 files, +208/-39, confined to the M1 allowlist (`src/assessment.mjs`,
  `src/capabilities.mjs`, `src/capability-registry.mjs`, `src/capacity.mjs`, `src/cli.mjs`,
  `test/model-availability.test.mjs`). No implementation or test file was modified by this review.
- `node --check` on all six changed files: all OK.
- `node --test test/model-availability.test.mjs`: 8 tests, 8 pass, 0 fail.
- `npm test`: 1564 tests, 1564 pass, 0 fail, 0 skipped (matches the lead's figure).
- Read `src/capacity.mjs:333-366`: `laneFreshness` emits `verification-missing`, `verification-invalid` (NaN or
  future) and `verification-old`; `laneModelAvailability` rejects any of them and also requires `lane.model === model`,
  so a wrong-model or absent verification cannot count. Direct probes confirmed `null` for garbage, future-dated,
  20-day-old (default 14-day window) and different-model lanes, and `true` for a 1-day-old exact-pin lane.
- Freshness window propagation: `fleet.policy.freshnessDays` is read in `readProjectFleet` (`src/assessment.mjs:377`),
  consumed by `localEligibility` (`:419`) and passed to both `laneModelAvailability` (`:440`) and
  `recommendFromCapabilities` (`:468`); `fleetProjects` (`src/capabilities.mjs:71`) and `buildSnapshot`
  (`src/capability-registry.mjs:224`) carry it into the registry; CLI `workplan` reads it at `src/cli.mjs:533`.
  Probe: a 20-day-old verification is `null` at 14 days and `true` at 30 days; the new fleet-read test covers the
  30-day case end to end.
- Gate paths: in `localEligibility` (src/assessment.mjs:438-443) an advertised-list agent without the pin returns
  `false` → "model X is not available", and a no-list agent without verification returns `null` → the "availability
  unknown" reason; neither reaches `readyLanes`. An agent that is not ready or not dispatchable is rejected both by
  the earlier lane checks (`:427-430`) and by `findModelAvailabilityRow` / `modelRowFromScan`.
- `findModelAvailabilityRow` (src/capabilities.mjs:23): probe with a pin absent from the snapshot rows returned
  `{available:false}` for an agent advertising `['x','y']` and `null` for a no-list agent, so a missing row cannot be
  mistaken for "advertised". An advertised non-empty list without the pin stays `false` even with a fresh lane
  verification in `buildWorkerProfile`, `localEligibility`, `recommendFromCapabilities` and CLI `workplan`.
- Hash behavior: test 8 confirms `capabilitiesHash` changes for `null → true` and `null → false`; a direct
  `buildSnapshot` probe produced distinct `factsHash` values for `modelAvailable` null/true/false
  (`src/capability-registry.mjs:237` now includes `w.readiness.modelAvailable`).
- Import graph: `capability-registry.mjs → capabilities.mjs → capacity.mjs`; neither `capabilities.mjs` nor
  `capacity.mjs` imports back, and both registry and assessment modules load without error. No new cycle.
- Consumer grep over `src/` and `public/`: other `.available` hits are unrelated (task counts, provider credits,
  orchestrator/snapshot availability). `src/plan.mjs:402` was analyzed above; no consumer silently changes behavior
  for `null` in a way that admits unknown availability.
- Karpathy guidelines: the diff is surgical (one new exported helper, one new row helper), adds tests per behavior,
  and introduces no new dependency, config or speculative abstraction.

## Areas not verified

- Did not re-run the new tests against base `9b7c052`; the base-failure claim (7/8) is taken from the task brief and
  the base behavior was inferred from the diff rather than executed (would require writing files outside the report
  allowlist).
- Did not exercise the real `copilot` CLI or any lane verification flow: the task forbids servers on 7317/7417,
  external network and reading provider keys. All verification evidence is fixture-based or code-level.
- Did not run the full vendor-specific JEV/assessor job end to end; `localEligibility`, `buildWorkerProfile`,
  `buildSnapshot` and `recommendFromCapabilities` were exercised directly and through tests.
- Did not evaluate real `docs/agents/fleet.json` lane contents beyond fixture shapes; no fleet file was edited.
