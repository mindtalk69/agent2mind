# Task: CP1 — a worktree marked running counts as busy only while its dispatcher is alive

Type: core

## Goal
`worktreeCounts` (src/capacity.mjs ~113) counts every worktree whose `.agent-status` says `state=running` as an
active run of that agent, which makes the agent `busy`. `agent-dispatch` writes `state=running` when a run starts
(`/usr/local/bin/agent-dispatch` line 166) and rewrites it only when the worker exits (line 200). If the
dispatcher is killed (a 7317 or 7417 restart kills workers in its cgroup; see the `note=killed-by-7317-restart`
entries in `agent-dispatch list`), the file says `running` forever. The lane then looks busy, and work queues
behind a run that does not exist, until someone cleans the worktree by hand.

Files:
- src/capacity.mjs
- test/capacity.test.mjs

## Classification and review
- Incorrect-result impact: high. Capacity drives routing: a wrong `idle` can put two runs on one lane, and a
  wrong `busy` stalls work. Two independent reviewers.
- Base: main.

## Facts (from /usr/local/bin/agent-dispatch)
- The worktree directory name is `slug(branch)`, which replaces every `/` with `-`. For example, branch
  `agent/codex/x` → directory `agent-codex-x`.
- A run in progress is a process whose argv is the dispatcher script with `run <agent> <branch> …`. In `ps -eo
  args=` it looks like `bash /usr/local/bin/agent-dispatch run codex agent/codex/x tasks/x.md --base … --timeout …`
  (the `--bg` parent re-executes itself with `nohup "$(realpath "$0")" run …`). `processCounts` already matches
  this form (~95).
- `.agent-status` has no pid. Do not change the dispatcher; it is outside this repo.

## Scope
1. **Liveness.** In `buildCapacity`, `worktreeCounts` gets the same process lines that `processCounts` uses (the
   `processLines` argument, the process snapshot, or a live `ps`). A worktree with `state=running` counts as an
   active run only when some process line is an `agent-dispatch run <agent> <branch>` invocation whose
   `slug(branch)` equals the worktree directory name and whose agent equals the status's `agent=`. Read the
   process lines once per `buildCapacity` call and share them; do not run `ps` twice.
2. **Orphans.** A `state=running` worktree with no matching dispatcher is an orphaned run. It does not count in
   `activeRuns` and does not make the agent busy. List it on the agent's capacity row as
   `orphanedRuns: [{ project, worktree, started }]` (`started` from the status line, or null). Add one reason:
   `<n> orphaned run(s): dispatcher not running (agent-dispatch clean <branch-dir>)`. Do not write to the worktree
   or to `.agent-status`; cleanup stays with the operator.
3. **Fail safe.** If the process list is unavailable (`ps` failed or timed out, so there is no snapshot and no
   lines), keep today's behaviour: every `state=running` worktree counts as active and nothing is called
   orphaned. Busy is the safe error; idle is not. Tell "unavailable" apart from "an empty list": pass `null` for
   unavailable. An explicit `processLines: []` in a test means no processes are running.
4. **Double counting.** One live run can match both `processCounts` (the dispatcher wrapper and the agent child)
   and `worktreeCounts`. Do not change that here; it is out of scope (noted in OV3 review N2).

## Acceptance criteria (each a test)
- [ ] `state=running` worktree plus a matching `agent-dispatch run <agent> <branch>` line → the agent is busy, and
      the worktree counts in `activeRuns`.
- [ ] `state=running` worktree with no matching line (`processLines: []`) → the worktree adds nothing to
      `activeRuns`; `orphanedRuns` lists it with project, worktree and started; the reason names it.
- [ ] A dispatcher line for the same agent but a different branch does not keep the worktree alive.
- [ ] A dispatcher line for the same branch but a different agent does not keep the worktree alive.
- [ ] Process list unavailable (`ps` fails; inject it through the existing snapshot or a stub, not a real
      failure) → the worktree still counts as active; no `orphanedRuns`.
- [ ] `state=done` worktrees are ignored as before.
- [ ] Existing capacity tests pass unchanged; `npm test` green.

Build the worktrees in a temp dir laid out as `<root>/<project>` and `<root>/.worktrees/<project>/<branch-dir>/.agent-status`,
the layout `worktreeCounts` reads.

## How to verify
```bash
node --check src/capacity.mjs
node --test test/capacity.test.mjs
npm test
```

## Out of scope
- Assessment jobs left `dispatched` by a killed dispatcher (completion side, `src/completion.mjs`).
- Cleaning or rewriting stale worktrees; `agent-dispatch` itself.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. No extra `ps` call per agent or per worktree.
