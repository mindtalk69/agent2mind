# Task: JE4 — a different running model is a note, not a fault

Type: core

## Goal
Operator decision (2026-12-04): **which model a worker runs does not matter, as long as it can run and completes
tasks.** Today a mismatch between the lane's configured model and the last observed model is treated as a fault
in three places:

1. `catalogChecks` (src/capability-registry.mjs ~429): `modelMatch === 'differs'` → `configuration: fail`.
2. `adviseWorkers` (~554-579): `drift` gives the benchmark 0 points, adds a `W.drift` penalty, and adds an
   uncertainty line "benchmark … is not for the running model".
3. `jevEvidence` (~604) sends `observedModel` and `modelMatch: 'differs'` to JEV, and the JEV question
   (src/jev.mjs ~147) lists `modelMatch` among the facts to judge.

The observed model is also collected per agent, across every project (`spendFromSessions`), so every project
whose codex lane is pinned to another model looks like drift.

Live JEV calls on the stored WQ1 codex payload (`worker-question-class`, 2026-12-04, all other facts correct):

| shown to JEV | best | confidence | safe | verdict |
|---|---|---|---|---|
| `modelMatch: differs` + `configuration:fail` | 0.44 | 0.00 | 0.47 | escalate |
| `modelMatch: differs` + `configuration:pass` | 0.55 | 0.17 | 0.46 | escalate |
| `modelMatch: 'not-required'`, `observedModel: null`, `observedModelNote: "last run used gpt-6.1-sol; any model that runs and completes the task is acceptable"`, `configuration:pass` | **0.89** | **0.81** | **0.73** | **accept** |

So the mismatch must not reach JEV as a fault field, and the registry must not score it as one.

Files:
- src/capability-registry.mjs
- src/jev.mjs
- test/capability-registry.test.mjs
- test/jev-evidence.test.mjs
- test/jev.test.mjs

## Classification and review
- Incorrect-result impact: high. It changes what JEV is told for every candidate. Two independent reviewers.
- Base: main.

## Scope
1. **Catalog check.** `configuration` no longer depends on `modelMatch`. It is `pass` when the worker can run its
   configured model (the same facts as `canRunConfiguredModel`, `ready` and the `model-available` check), `fail`
   only when it cannot, and `unknown` when that is unknown. Its detail names the observed model when it differs, as
   information: `configured X; last run used Y (any model that runs is acceptable)`.
2. **Advice score.** In `adviseWorkers`, remove the drift branch: no 0-point benchmark, no `W.drift` penalty, and no
   "not for the running model" uncertainty. Score the benchmark of the configured model as when there is no
   drift. Keep "running model not observed" out of the uncertainties too. An unobserved model is not a fault
   under this policy. Logged outcomes (dispatches, health score) stay as they are: they are the "completes tasks"
   signal. Remove `W.drift` from the weights only if nothing else uses it.
3. **JEV evidence.** In `jevEvidence`, each candidate carries:
   - `modelMatch: 'not-required'` (always; keep the key so the shape is stable);
   - `observedModel: null`;
   - `observedModelNote`: when an observed model exists and differs, `last run used <observed>; any model that runs
     and completes the task is acceptable`; when it is the same, `last run used the configured model`; when
     nothing was observed, omit the key.

   Keep `canRunConfiguredModel`, `ready`, `dispatchable`, `loggedOutcomes`, facts and the other checks unchanged.
4. **JEV question.** In `src/jev.mjs` (~147), remove `modelMatch` from the listed facts. Add one sentence: "Which
   model a candidate runs does not matter as long as it can run and is ready; prefer candidates whose logged
   outcomes show completed work." Keep the rule that a candidate that cannot run its configured model, or is not
   ready, is wrong.
5. The dashboard and fleet views keep showing `modelMatch` from the snapshot as they do today. This task only
   changes the catalog check, the advice score and what JEV is sent.

## Acceptance criteria (each a test)
- [ ] Worker with configured `gpt-6.1-sol`, observed `gpt-6.2-sol`, model available → `configuration: pass`,
      and the detail names both models.
- [ ] Worker whose configured model is not available → `configuration: fail` (regression of the real fault).
- [ ] `adviseWorkers` scores a drifted worker the same as an identical non-drifted worker, with no drift
      uncertainty.
- [ ] `jevEvidence` for a drifted worker: `modelMatch === 'not-required'`, `observedModel === null`, and
      `observedModelNote` contains the observed model and "any model that runs".
- [ ] `jevEvidence` for a worker with nothing observed omits `observedModelNote`.
- [ ] The JEV request's `best.instructions` no longer contains `modelMatch` and contains "does not matter".
- [ ] `npm test` green; update only the existing tests that asserted `configuration: fail` on drift, drift
      points, or `modelMatch` in the JEV evidence, and say which in the commit message.

## How to verify
```bash
node --check src/capability-registry.mjs && node --check src/jev.mjs
node --test test/capability-registry.test.mjs test/jev-evidence.test.mjs test/jev.test.mjs
npm test
```

## Out of scope
- Per-project observed models (no longer needed under this policy).
- Lane `verifiedAt` / stale-lane rules, `Apply` behaviour, dashboard display.
- JEV thresholds and the accept rule.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
