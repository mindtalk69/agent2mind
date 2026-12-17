# Task: supervisor reassessment, close two lost-lane cases the cheap test misses (S1 follow-up)

Type: core, high impact (src/assessment.mjs runs for every project). Base: `main`. Independent review follows.
Context: the reassess-loop fix is merged (`tasks/reports/assessment-reassess-loop.md`, "Known limits accepted at merge", item S1). agy's re-check
(`tasks/reviews/assessment-reassess-loop-fix-agy-review-2026-12-16.verdict.json`) accepted it with one should-fix, which is this task.

Files: src/assessment.mjs, test/assessment-reassess-loop-headroom.test.mjs, tasks/reports/assessment-reassess-loop.md

## What is wrong
`tick()` decides cheaply whether a `qualified` job's proposed lane is lost, so it can bypass the 5-minute `reassessCooldownMs`
(see `suspectedLoss` / `checkAvailability`, around `src/assessment.mjs` line 2958). The test only asks whether the proposed model is still
advertised: `readyModels.get(proposal.agent)?.has(proposal.model)`, built by `snapshotReadyModels(caps)`. Two real losses pass that test, so the
job keeps its stale proposal until the cooldown ends (or until the assessment TTL when the capabilities hash did not change):

1. **Token headroom becomes exhausted.** `checkLocalEligibility` already blocks a lane whose agent has `capacity.tokenHeadroom === 'exhausted'`
   (the `capacity exhausted (...)` reason, around line 1030), but `capabilitiesHash` ignores capacity and `suspectedLoss` ignores it, so nothing wakes the check.
2. **An unpinned lane's `currentModel` switches.** For a fleet lane with no pinned `model`, the model is `agent.currentModel` (around line 1037). If
   `currentModel` moves away from `proposal.model` while the old model is still advertised `available`, `readyModels` still contains the old model, so no loss is suspected and
   the job would dispatch on a model different from the one that was qualified.

## Fix
Extend the cheap test, not the expensive one. Both cases must feed the same confirm path that exists today: a suspected loss runs `checkLocalEligibility` once and
compares the shortlist, and the result is memoized per job and `availabilityKey`.
- Add the two conditions to the suspected-loss test on the already-read snapshot (O(1) per job, no extra file reads). Use a distinct `availabilityKey` suffix for each
  (for example `:headroom-exhausted`, `:model-switched`) so a condition that persists for many ticks runs the full check once, not every tick.
- Unknown headroom (`null`/missing) is not exhausted. A `busy` status is not a loss. A lane whose fleet pin names a model is governed by the pin, so a `currentModel` change must not count for it.
- Reassess only when the full check confirms (`lostLane` or `changed`), exactly as the current code does. Do not weaken the cooldown for unrelated churn.
- Do not change any other trigger, the report key, or the submit race check.

## Tests (new file `test/assessment-reassess-loop-headroom.test.mjs`; each must fail on the current head)
Copy the fixtures and style of `test/assessment-reassess-loop.test.mjs`.
1. Qualified job inside the cooldown, capabilities hash unchanged, proposed agent's `tokenHeadroom` flips to `exhausted`: reassessed on the next tick and the proposal moves to a fallback (or the job blocks when none exists).
2. Same flip with `tokenHeadroom: null`: NOT reassessed.
3. Unpinned lane, `currentModel` switches away from the proposal inside the cooldown: reassessed at once.
4. Pinned lane, `currentModel` changes: NOT reassessed because of that change.
5. Headroom stays exhausted for 20 ticks: the eligibility check runs once (count the calls); when headroom recovers it recomputes once.
6. Existing storm guard: a usable but unadvertised pin still does not reassess every tick (keep the existing tests passing unchanged).
Report the steady per-tick cost at 200 qualified jobs before and after; it must not rise.

## Report
In `tasks/reports/assessment-reassess-loop.md` remove S1 from "Known limits accepted at merge" and add a short "S1 closed" note with the test names and the cost numbers. Keep N1 and N2 as they are.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-reassess-loop-headroom.test.mjs test/assessment-reassess-loop.test.mjs
node --test test/assessment-*.test.mjs
bash -lc 'npm test'
```
The new tests must fail against `main`'s `src/assessment.mjs`; say which ones do.
