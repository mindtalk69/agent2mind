# Task: three-state model availability (M1)

Type: core

## Goal
An agent whose CLI publishes no model list (copilot: `modelsCmd: null`, `advertised: []`) gets every model marked
`available: false` at `src/capabilities.mjs:217`, because availability requires the model to be advertised. So the
copilot lane (pin `mai-code-2`) shows `canRunConfiguredModel: false`, the assessment gate marks it ineligible
("model mai-code-2 is not available", `src/assessment.mjs:435`) and JEV rates it "wrong". Proven false on
2026-11-30: `copilot --model mai-code-2 -sp "Reply with exactly: OK"` -> OK, exit 0, while
`copilot --model no-such-model-xyz ...` -> `Model "no-such-model-xyz" is not available`, exit 1.
Plan `tasks/model-availability.plan.json` r1, task M1.

Files:
- src/capacity.mjs
- src/capabilities.mjs
- src/capability-registry.mjs
- src/assessment.mjs
- src/cli.mjs
- test/model-availability.test.mjs

## Spec
1. New export in `src/capacity.mjs`, next to `laneFreshness` (single owner of the rule):
   ```js
   // available: true  - the agent advertises the model, or it advertises no list and a fresh lane verification covers it
   //            false - the agent advertises a list without the model, or is not ready / not dispatchable
   //            null  - the agent advertises no list and no fresh verification covers the model (unknown, not false)
   export function laneModelAvailability({ lane = null, model, modelRow = null, freshnessDays = 14, now = Date.now() } = {})
     -> { available: true|false|null, source: 'advertised'|'not-advertised'|'lane-verified'|'unknown'|'not-ready', reason: string }
   ```
   - `modelRow.available === true` -> `{true,'advertised'}`; `modelRow.available === false` -> `{false, ...}` (`'not-ready'`
     when `modelRow.reason` says so, else `'not-advertised'`). `modelRow` missing or `available === null` -> lane check.
   - Lane check: `lane && lane.model === model` and `laneFreshness(lane, { liveModel: model, freshnessDays, now })` has no
     code starting with `verification-` -> `{true,'lane-verified'}`; otherwise `{null,'unknown'}`. Only the verification
     age counts here (pass `liveModel: model` so pin/live drift does not decide it).
2. `src/capabilities.mjs` model rows (~line 211-224): when `advertisedList` is empty (the agent publishes no list), a
   non-advertised model gets `available: null` and `reason: 'agent publishes no model list'`, unless the agent is not
   ready or not dispatchable (then `false`). When the agent advertises a non-empty list, behavior is unchanged.
   Line ~151 (recommend rows): `m.available === null` counts only when the row's lane passes `laneModelAvailability`
   (true); `false`/unknown stay skipped.
3. `src/assessment.mjs` `localEligibility` (~line 433-435): use `laneModelAvailability({ lane, model, modelRow,
   freshnessDays: fleet.policy?.freshnessDays, now })`. `false` -> existing reason `model X is not available`;
   `null` -> reason `model X availability unknown (the agent publishes no model list); re-verify the lane`; `true` ->
   eligible. `capabilitiesHash` (~line 387): include rows where `m.available !== false`, so a snapshot that turns
   null into false still changes the hash.
4. `src/capability-registry.mjs` `buildWorkerProfile` (~line 146, 171): `modelAvailable` comes from
   `laneModelAvailability` with the lane it already has (null-safe: no agent -> null as today).
5. `src/cli.mjs` (~line 541): `modelAvailable` from the same helper instead of `!!modelRow.available`.
6. Do not change `src/plan.mjs` (`modelAvailable === false` already blocks only on false).

## Acceptance criteria
- [ ] `test/model-availability.test.mjs` covers the helper: advertised -> true; listed agent without the model -> false;
      no list + lane verified 1 day ago for this model -> true/'lane-verified'; no list + verification 20 days old,
      missing, in the future, or for another model -> null/'unknown'; not-ready row -> false.
- [ ] A copilot-shaped agent (`advertised: []`, `models: ['mai-code-2']`, ready, dispatchable) gives a model row with
      `available: null`; with a lane pinned `mai-code-2`, `verifiedAt` 1 day old: `buildWorkerProfile(...).readiness.modelAvailable === true`
      and `localEligibility` lists it eligible; with no `verifiedAt`: `modelAvailable === null` and ineligible with the
      "availability unknown" reason.
- [ ] An agent that advertises `['a','b']` with pin `c` stays `false` / "is not available" (regression guard).
- [ ] The copilot-shaped tests fail on the base commit. `node --check` on changed files; `npm test` green.

## How to verify
```bash
node --test test/model-availability.test.mjs && npm test
```

## Constraints
- Only the files above. No network, no new dependency. Do not edit `docs/agents/fleet.json` or any lane.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Keep the comments short and in plain words.
