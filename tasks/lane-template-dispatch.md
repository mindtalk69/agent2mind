# Task: LT1 — agent-project accepts agents the dispatcher runs through an A2M_RUN_ template

Type: core

## Goal
omp's first dispatch (T-OMP1, 2026-12-05 00:18) failed in 4 s with `exit_2`. Dry run:
`bin/agent-project /home/orca/projects/agent2mind --lane "core implementation" --agent omp --brief tasks/review-corpus-script-test.md --dry-run`
→ `agent-project: dispatcher /usr/local/bin/agent-dispatch has no branch for omp`.

The shared dispatcher runs agents without their own `case` branch through `run_template()` and the `A2M_RUN_<ID>` argv
template from env.sh (`/usr/local/bin/agent-dispatch` ~97-101; env.sh has `A2M_RUN_OMP="${A2M_RUN_OMP-omp}"`). `omp -p
--auto-approve --model openrouter/tencent/hy4-flash "reply with the word ok"` works from the shell (exit 0).

The scan already knows this: `src/scan.mjs` ~549-555 sets `dispatchVia = 'template'` when the dispatcher has
`run_template()` (`dispatcherBranches(...).generic`), the agent has a template, and its headless test passed; that row
is `dispatchable: true`. But `validateLane` (`src/lane.mjs` ~211-216) uses `dispatcherHasAgent(file, agent)` (line 30),
which only matches a literal `agent)` branch, so every template agent (omp, and any other `A2M_RUN_` agent) is refused at
dispatch while Hermes lists it as eligible.

Files:
- src/lane.mjs
- test/lane.test.mjs

## Classification and review
- Incorrect-result impact: high (dispatch path for every project). Two independent reviewers.
- Base: main.

## Scope
1. In `validateLane`, a lane passes the dispatcher check when **either** `dispatcherHasAgent(dispatcher, agent)` is true
   (unchanged) **or** the scan row says `dispatchVia === 'template'` **and** the dispatcher file actually named here has
   generic template support (`dispatcherBranches(read(dispatcher)).generic` from src/scan.mjs, or an equivalent check
   in lane.mjs that looks for `run_template()` in that file). The second condition matters for project-private
   dispatchers: a scan of the shared dispatcher must not vouch for a different file.
2. `checks.dispatcher` records which path passed: `'branch'`, `'template'` or `false` (today it is a boolean; keep
   `true`-like truthiness for `'branch'`/`'template'` callers, and update any caller in Files that compares with `=== true`).
3. The error text for a refused agent stays `dispatcher <file> has no branch for <id>`, extended with
   ` and no A2M_RUN_ template` when the template path also failed.
4. Do not change the scan, the dispatcher, env.sh or bin/agent-project.

## Acceptance criteria (each a test in test/lane.test.mjs)
- [ ] Dispatcher file containing `run_template()` and no `omp)` branch + scan row `{id:'omp', dispatchVia:'template',
      dispatchable:true, ready:true, ...}` → `validateLane(...).ok === true`, `checks.dispatcher === 'template'`.
- [ ] Same row, dispatcher file **without** `run_template()` → not ok, error mentions "no A2M_RUN_ template".
- [ ] Row without `dispatchVia: 'template'` and no branch → not ok (regression).
- [ ] The existing goose/kimi assertions (~line 80-92) still hold; `checks.dispatcher === 'branch'` for goose.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/lane.mjs
node --test test/lane.test.mjs
bin/agent-project /home/orca/projects/agent2mind --lane "core implementation" --agent omp --brief tasks/review-corpus-script-test.md --dry-run
npm test
```
The dry run must no longer print "has no branch for omp" (it only validates; it does not dispatch).

## Existing tests that touch this area
test/lane.test.mjs (dispatcherHasAgent, validateLane) and any test asserting `checks.dispatcher === true` — find them with
`grep -rn "checks.dispatcher" test src`. If one outside Files needs a change, stop and report.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
