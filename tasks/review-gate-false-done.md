# Task: a review worker that produced no verdict must not count as done (Hermes review-gate false done)

Type: core, high impact (src/assessment.mjs and src/delegation.mjs run for every project). Base: `main`. Independent review follows.
Files: src/assessment.mjs, src/delegation.mjs, test/assessment-review-gate-false-done.test.mjs, tasks/reports/review-gate-false-done.md

## What happened (2026-12-17, evidence, all read from the stores)
Hermes' automatic review gate dispatched reviews of branch `agent/codex/assessment-reassess-loop-headroom` (gate id `a84a994d38ec93e6`):
- opencode failed at once (exit 1, subscription ended, class `unknown`), pi failed (exit 1, class `auth`, 401): both were handled as designed.
- **codebuddy** (`asm-review-a84a994d38ec93e6-codebuddy-3f4b08183a3f0b02`, branch `agent/codebuddy/review-a84a994d38ec93e6-codebuddy-r478870cac58312f3`) ran 57 seconds and exited 0. Its whole log after setup was one line:
  `429 Credits exhausted. Please visit the link below to purchase add-on packs and get more credits: https://www.codebuddy.ai/profile/usage (...)`.
  It reviewed nothing and wrote no verdict. Hermes recorded `worker.done`, set the job to `verifying` with the summary "Worker codebuddy completed <branch> with 1 commit(s); awaiting verification.", and the job stayed in `verifying` for more than 3.5 hours: no failure, no supervision report, no notice to the orchestrator.
- The "1 commit" is not the worker's. The review branch is created from the unmerged implementation branch, and `git rev-list --count <base>..<branch>` was **0**.

## Three defects
1. **Success is judged by `commits > 0` alone** (`src/assessment.mjs`, the `status.state === 'done' && status.exit === 0 && status.commits > 0` test around line 2618, and the similar test around line 352). The `commits=` figure is written by the shared `agent-dispatch` script (outside this repo; do NOT edit it); for a review branched from an unmerged branch it can include the base's commits. A review task's deliverable is a verdict file; `hasReviewOutput(job)` (around line 167) already checks for it but is used only on the failure path.
2. **The log of a finished run is never classified** when exit is 0 and commits > 0, so a provider error printed by a worker that then exits 0 is lost. `classifyFailure` (`src/delegation.mjs`) on the exact codebuddy log returns `rate_limit` (signal `429`), not `credits`, because the `credits` rule lacks the wording "Credits exhausted" / "add-on packs" and `rate_limit` matches `\b429\b`. With `credits` the existing path would mark codebuddy dry, notify once and forward the review (`failureClass.class === 'credits'` handling in `assessment.mjs`).
3. **No bound on `verifying` for a review**: if no verdict ever appears, nothing surfaces it.

## Fix
1. For a review task (the job carries `reviewOf` or `taskType: 'review'`; find the existing predicate), a `done`/exit 0 run counts as completed only when its verdict file exists (reuse `hasReviewOutput`/`verdictPathFor`). Otherwise treat it as a failed attempt: classify `status.logTail` with `classifyFailure` (exit 0 and no verdict is a failure for a review), record `failure` with that class, and let the existing recovery ladder handle it (`credits` marks the agent dry and forwards, `rate_limit` waits, `unknown` goes to the orchestrator). Do not change how non-review tasks are judged.
2. Add the credits wording to the `credits` rule in `FAILURE_RULES`: `credits? exhausted`, `out of credits`, `purchase add-on packs`, `no credits`/`credit balance`. It must run on provider log blocks like the existing rule (the `providerLogBlocks` quoting guard stays), must not fire on test output or quoted diffs, and the exact codebuddy log must classify as `credits`. Existing `rate_limit` cases (for example `HTTP 429 ... Limit resets at`) stay `rate_limit`.
3. A review job in `verifying` with no verdict file after `reviewVerdictWaitMs` (default 30 minutes, config next to the other supervisor timings, overridable in tests) is reported once as `awaiting-orchestrator` with a summary naming the branch and the wait; it must not repeat every tick and must not trigger for a review whose verdict exists.
Do not touch `/usr/local/bin/agent-dispatch`, the report-key logic, or the reassess-loop code merged earlier.

## Tests (new file `test/assessment-review-gate-false-done.test.mjs`; 1, 2 and 4 must fail on main)
1. `classifyFailure` on the exact codebuddy log, with exit 0 and exit 1: `credits`.
2. A review worker finished with exit 0, `commits: 1`, no verdict file, log containing that line: the job is a failed attempt with class `credits`, codebuddy is marked dry, and a replacement review is queued for another reviewer; it is NOT `verifying`.
3. A review worker finished with exit 0 and a verdict file: `verifying` as before (guard).
4. A review left in `verifying` with no verdict for longer than `reviewVerdictWaitMs`: exactly one `awaiting-orchestrator` report across many ticks; none when the verdict exists.
5. A code (non-review) worker with exit 0 and commits > 0: `verifying` as before. A `rate_limit` log (`HTTP 429 ... Limit resets at`) still classifies `rate_limit`; a test-output line containing "credits exhausted" in a quoted block does not classify `credits`.
Report the per-tick cost at 200 qualified jobs before and after; it must not rise. In `tasks/reports/review-gate-false-done.md` write what was changed, the test names and which fail on main, and state that the `commits=` count comes from the shared `agent-dispatch` and was not changed.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/delegation.mjs
node --test test/assessment-review-gate-false-done.test.mjs
node --test test/assessment-*.test.mjs test/delegation.test.mjs test/completion.test.mjs
bash -lc 'npm test'
```
The new tests must fail against `main`'s sources; say which ones do.
