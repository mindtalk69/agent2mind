# Task: CP2 — a dispatched job whose dispatcher died is reported as a killed run, not left dispatched

Type: core

## Goal
CP1 (merged a76a04f) stopped the capacity scan from counting a `state=running` worktree whose `agent-dispatch run`
process is gone. The assessment job of that run is still stuck:

- The supervisor tick (`src/assessment.mjs` ~1956, "Consume runtime completions") reads
  `.agent-status` through `readRunStatus` (src/completion.mjs). For `agent-dispatch` runs it skips every
  non-terminal status (`if (!remote && !terminal) continue;`). A killed dispatcher never writes a final status, so
  the job stays `dispatched` forever.
- `activeWork` (~1146) counts every `dispatched` job, so `laneBusy` keeps the lane busy and its `files` block other
  tasks. Nothing reports a failure, so the Orchestrator never hears about it.

A 7317 or 7417 restart kills the workers in its cgroup (see `note=killed-by-7317-restart` in `agent-dispatch list`).
That is the usual way this happens.

Files:
- src/assessment.mjs
- src/capacity.mjs
- src/completion.mjs
- src/delegation.mjs
- test/assessment-orphaned-run.test.mjs (new)
- test/completion.test.mjs
- test/capacity.test.mjs
- test/delegation.test.mjs

## Classification and review
- Incorrect-result impact: high. A false "dead" reports a live run as failed and can lead to a duplicate retry.
  Two independent reviewers.
- Base: main.

## Scope
1. **One liveness rule, shared.** In `src/capacity.mjs`, export `readProcessLines()` (it exists; it returns `null`
   when `ps` is unavailable) and a new `dispatcherRunning(lines, agent, branch)`. It returns `true` when a line
   matches `DISPATCH_RUN` with that agent and exactly that branch, `false` otherwise. CP1's `worktreeCounts` keeps
   its behaviour but uses this helper for its branch match; keep its slug fallback for an unknown branch as it is.
2. **Detect.** In the completion loop, for a local `agent-dispatch` job (`!remote`) whose status is `running`:
   - Read the process lines once per tick, before the loop, and only if at least one such job exists. When the
     lines are `null` (ps unavailable), skip the check: the job stays `dispatched`, as today.
   - The job is a suspect when `dispatcherRunning(lines, steps.dispatch.agent, steps.dispatch.branch)` is false
     and `steps.dispatch.at` is more than 2 minutes old. Make the grace a constant next to `ASSESSMENT_DEFAULTS`.
   - It is confirmed orphaned only when it was also a suspect on an earlier tick at least 60 s before. Keep the
     first-seen time in memory in the assessor (a `Map` from job id + run to time). Do not write it to the store. A
     service restart then only delays detection by one tick. Clear the entry as soon as the dispatcher is seen, the
     status changes, or the job leaves `dispatched`.
   - A missing status (`readRunStatus` returned `null`) is out of scope; leave it as today.
3. **Report.** For a confirmed orphan, take the completion through the existing path, so the store lease, plan
   and review-gate handling stay the same: `claimCompletion` with
   `{ state: 'failed', exit: null, commits: null, branch,
   completedAt: now, orphaned: true }`, then `api.failure` with
   `summary: "worker dispatcher not running on <branch>: run ended without a final status (killed or host restart)"`,
   `stopped: true`, `log: <tail of .agent.log>`, `evidence` including `orphaned: true`.
   - **Log tail (revision 2, after codex asked):** in `src/completion.mjs`, `readRunStatus` also returns
     `worktree` (the resolved path) in its result for every state. Export a function
     `readLogTail(worktree)` that reuses the existing bounded `logTail` on `<worktree>/.agent.log`. The `running`
     result keeps `logTail: ''`; read the tail only for a confirmed orphan. Add a test for the `worktree` field
     and the export in test/completion.test.mjs.
4. **Classify.** `classifyFailure({ log, exitCode, commits })` (src/delegation.mjs ~689) gains an `orphaned`
   option. With `orphaned: true` it returns `{ class: 'killed', signal: 'dispatcher not running (orphaned run)',
   exitCode, commits }` before any log or exit-code rule. Its caller in src/assessment.mjs (~1680) passes
   `orphaned: evidence.orphaned === true`. `killed` already routes to the Orchestrator (`~746`). Do not change that route, and do not
   retry automatically.
5. A gate review job (`task.reviewOf`) goes through the same path. RG4's failed-reviewer replacement then applies
   as it does for any worker failure; add no new logic for it.

## Acceptance criteria (each a test)
- [ ] `dispatched` job, status `running`, no matching dispatcher line, dispatch older than 2 min: the first tick
      leaves it `dispatched`; a tick ≥ 60 s later reports a failure classed `killed`, and the job leaves
      `dispatched` (to the state the existing failure path gives a `killed` run).
- [ ] Same, but the dispatcher line is present on the second tick → no failure; the suspect entry is cleared.
- [ ] Dispatch younger than 2 minutes → never a suspect.
- [ ] Process lines unavailable (`null`) → no failure, however long it waits.
- [ ] A dispatcher line for the same agent but another branch does not count as alive.
- [ ] Status `done` behaves exactly as before (regression).
- [ ] `classifyFailure` with `orphaned: true` evidence → `killed`, even
      with exit null and an empty log.
- [ ] `dispatcherRunning` unit tests in test/capacity.test.mjs; all CP1 tests still pass.
- [ ] `npm test` green.

Inject time, process lines and `readRunStatus` through the existing `createAssessor` overrides (`now`,
`readRunStatus` or `readStatus`, and a new `readProcessLines` override). Add no sleeps.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/capacity.mjs && node --check src/delegation.mjs && node --check src/completion.mjs
node --test test/assessment-orphaned-run.test.mjs test/capacity.test.mjs test/delegation.test.mjs
npm test
```

## Out of scope
- Runs with a missing `.agent-status` or worktree; remote runtimes (they have their own status).
- Rewriting `.agent-status` or cleaning worktrees; `agent-dispatch` itself.
- Restarting services without killing workers.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. One `ps` read per tick at most, and none when no local job is
  `running`.
