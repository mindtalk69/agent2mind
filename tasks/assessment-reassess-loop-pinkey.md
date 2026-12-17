# Task: supervisor reassessment, key the unpinned-lane test by agent and lane (M1 from the S1 follow-up review)

Type: core, high impact (src/assessment.mjs runs for every project). Base: `main`. Independent review follows.
Context: the S1 follow-up is merged (`tasks/reports/assessment-reassess-loop.md`, "Known limits accepted at merge of the S1 follow-up", item M1). agy's review
(`tasks/reviews/assessment-reassess-loop-headroom-agy-review-2026-12-17.verdict.json`) accepted it and reproduced this should-fix with a two-lane fleet.

Files: src/assessment.mjs, test/assessment-reassess-loop-pinkey.test.mjs, tasks/reports/assessment-reassess-loop.md

## What is wrong
In `tick()`, the `model-switched` loss reason (around line 2969, the `fleetPins` block) decides whether the proposed lane is unpinned with
`new Map(fleet.lanes.map((lane) => [lane.agent, lane.model]))`, keyed by agent only. A proposal carries a `lane` name (`proposal.lane`, set from
`lane.lane` when the shortlist is built), and `readProjectFleet` normalises lanes to `{ agent, lane: l.lane || '', model: l.model ?? null, ... }`.
For an agent with two lanes, one pinned and one not, the last lane in the file wins:
- unpinned lane first, pinned second: the map says "pinned", a `currentModel` switch on the unpinned lane is MISSED until the 5-minute cooldown ends (false negative);
- pinned lane first, unpinned second: the map says "unpinned", so a `currentModel` change on the pinned lane starts one extra, harmless, memoized eligibility check (false positive).

## Fix
Decide pinned or unpinned for the lane the proposal actually names.
- Candidate lanes = `fleet.lanes` entries whose `agent` equals `proposal.agent` and, when `proposal.lane` is a non-empty string, whose `lane` equals `proposal.lane`.
- The proposal counts as unpinned only when there is at least one candidate and every candidate has no pinned model. Any pinned candidate means the pin governs and `model-switched` does not apply.
- A proposal with no lane name (older stored records) falls back to all lanes of that agent, with the same rule.
- Keep the per-tick cache keyed by `fleet.hash`, but build the lookup so it stays O(1) per job after the first job of a tick (for example a Map from agent to an array of `{ lane, pinned }`).
- Do not change the other loss reasons, their precedence, the memo keys, the cooldown, the report key, or the race check. Do not touch the pre-existing `fleet.lanes` null throw (line 875): it is out of scope.

## Tests (new file `test/assessment-reassess-loop-pinkey.test.mjs`; the first and third must fail on main)
Copy the fixtures and style of `test/assessment-reassess-loop-headroom.test.mjs`.
1. One agent, lanes in file order [unpinned `core`, pinned `review`], proposal lane `core`, `currentModel` switches inside the cooldown with an unchanged hash: reassessed at once.
2. Same agent, order reversed [pinned `review`, unpinned `core`], proposal lane `core`: reassessed at once (guard, passes on main too).
3. Order [pinned `review`, unpinned `core`], proposal lane `review`, `currentModel` switches: NOT reassessed and the eligibility check is not run at all for that reason (count the calls).
4. Proposal without a lane name and a mixed agent (one pinned, one unpinned lane): the pin governs, no `model-switched` check.
5. The fleet changes between ticks (new `fleet.hash`) from mixed to all-unpinned: the lookup is rebuilt and the switch is then detected.
6. All the existing headroom and reassess-loop tests still pass unchanged.
Report the steady per-tick cost at 200 qualified jobs before and after; it must not rise.

## Report
In `tasks/reports/assessment-reassess-loop.md` remove M1 from "Known limits accepted at merge of the S1 follow-up" and add a short "M1 closed" note with the test names and the cost numbers. Keep the other two limits.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-reassess-loop-pinkey.test.mjs test/assessment-reassess-loop-headroom.test.mjs test/assessment-reassess-loop.test.mjs
node --test test/assessment-*.test.mjs
bash -lc 'npm test'
```
The new tests must fail against `main`'s `src/assessment.mjs`; say which ones do.
