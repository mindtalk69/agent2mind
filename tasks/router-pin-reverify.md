# Task: RP1 — a router model pin (copilot `fusion`) can be re-verified and is not flagged as drift

Type: core

## Goal
On 2026-12-05 the operator switched copilot to `--model fusion`. Fusion is a Copilot-managed **router**: the
first run on it (AR5, branch agent-copilot-a2a-check-notes) recorded `modelsUsed: { "gpt-6-luna": 17 }`.
Two places compare the lane pin with the model a run used, and both fail for a router pin:

1. `pinRunEvidence` (`src/lane.mjs` ~line 108) skips every run whose `used !== lane.model`, so
   `node src/cli.mjs lane agent2mind --lane "core implementation" --agent copilot --reverify` fails with
   "copilot does not list fusion and no run since … used it". The lane stays stale for good.
2. `buildLane` in `src/fleet-audit.mjs` (~lines 285-294) raises `pin-used-drift` with severity `block` when
   the last run's used model differs from the pin.

Fix: an agent can declare **router models** in `data/agents.json`, and a router pin is satisfied by any
run of that agent after the flag change, whatever model the router picked.

1. `data/agents.json`: on the `copilot` entry add `"routerModels": ["fusion", "auto"]` (`auto` is the
   documented `--model auto` of `copilot --help`). No other entry changes.
2. `src/scan.mjs` (~line 596, where `flag`, `flagVerified` etc. are copied from `def`): copy
   `routerModels` onto the agent row as an array of non-empty strings (`[]` when absent or invalid).
3. `src/lane.mjs`: `pinRunEvidence(lane, runs, { flagsChangedAt, routerModels = [] })`. When
   `routerModels` includes `lane.model`, accept the newest run of `lane.agent` at or after `flagsChangedAt`
   regardless of its used model, and return `{ branch, at, used, via: lane.model }`. `used` is the model the
   run recorded (it may be null). Without a router pin the behavior is unchanged.
4. `src/cli.mjs` (`readLaneRunEvidence`, ~line 50, and the reverify path ~lines 178-190): pass
   `routerModels: observed.routerModels` to `pinRunEvidence`. The recorded verification keeps the **pin**
   (`fusion`) as the lane model, as it does today for a matched run.
5. `src/fleet-audit.mjs` `buildLane`: when the agent's `routerModels` (from the `agents` index) includes the
   pin, do not raise `pin-used-drift`. Instead add an `info` finding with code `router-pin` and detail
   `pinned router <pin>; last run used <used>` when a last run exists.

Files:
- data/agents.json
- src/scan.mjs
- src/lane.mjs
- src/cli.mjs
- src/fleet-audit.mjs
- test/lane-reverify.test.mjs
- test/fleet-audit.test.mjs

## Classification and review
- Incorrect-result impact: moderate. Verification evidence: a too-broad match could mark a lane verified
  on the wrong model. One reviewer.
- Base: main.

## Acceptance criteria
- [ ] test/lane-reverify.test.mjs: with `routerModels: ['fusion']` and a lane pinned to `fusion`, a copilot
      run after `flagsChangedAt` with `modelsUsed: { 'gpt-6-luna': 17 }` is evidence
      `{ used: 'gpt-6-luna', via: 'fusion' }`.
- [ ] Same setup, but the run is before `flagsChangedAt` → no evidence.
- [ ] Same setup, but the run belongs to another agent → no evidence.
- [ ] Without `routerModels` (or with a pin not in it), a run that used another model is still no evidence
      (regression guard for today's behavior).
- [ ] test/fleet-audit.test.mjs: router pin + last run on another model → no `pin-used-drift`, one `router-pin`
      info finding. A non-router pin still gets `pin-used-drift` `block`.
- [ ] Scan: the copilot row carries `routerModels: ['fusion', 'auto']`; agents without the field get `[]`.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/lane.mjs && node --check src/cli.mjs && node --check src/fleet-audit.mjs && node --check src/scan.mjs
node --test test/lane-reverify.test.mjs test/fleet-audit.test.mjs
npm test
```

## Out of scope
- `pin-live-drift`, the dashboard, other agents' router modes, fleet.json lanes (the Orchestrator
  re-verifies the copilot lane after merge).

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state only in tests; no network.
