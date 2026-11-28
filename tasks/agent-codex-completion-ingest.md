# Task: the loop notices when a worker finishes (PRD T6, agent-dispatch runtime)

Type: core

## Goal
Today nothing reads a worker's completion: `markVerifying` has no production caller (loop review L-B3), a finished
job stays `dispatched`, a failed one is only seen if someone runs `hermes-cli failure` by hand, and the orchestrator
dispatches every review manually. Add completion ingestion for the agent-dispatch runtime (the first runtime adapter,
PRD D1), driven by the existing assessment supervisor tick.

Files:
- src/completion.mjs
- src/assessment.mjs
- test/completion.test.mjs

## Facts (verify)
- agent-dispatch writes `<worktree>/.agent-status` as one line of `key=value`: `state=running|done|failed|setup-failed
  exit=<rc> agent=<id> base=<sha> started=<iso> finished=<iso> commits=<n>`, and the worker log to `<worktree>/.agent.log`
  (`/usr/local/bin/agent-dispatch` lines ~153-187). Worktrees live under `<projects>/.worktrees/<repo>/<branch with / -> ->`,
  discoverable with `git -C <projectRoot> worktree list --porcelain`.
- A dispatched assessment job records its branch in `job.steps.dispatch.branch` (`src/assessment.mjs` ~779-785).
- `api.failure({ assessmentId, stopped: true, summary, log, exitCode, commits })` classifies and recovers (T0/T18/T19).
- Plan-backed jobs: `markVerifying(plan, { taskId })` in `src/plan.mjs`.

## Scope
- In scope:
  1. `src/completion.mjs`: `readRunStatus(projectRoot, branch, { exec })` → `{ state, exit, commits, finished, logTail }` or
     `null` when unknown; pure parsing of `.agent-status`, async `git worktree list` (no sync child processes; inject `exec`).
  2. In the supervisor tick (`src/assessment.mjs`), for jobs in `dispatched`: read the run status;
     - `done` with exit 0 and commits > 0 → job state `verifying`, record `{ completedAt, commits, branch }`; plan-backed →
       `markVerifying` through the plan store; emit a coordination event `worker.done`;
     - `done` with 0 commits, `failed`, `setup-failed` → `api.failure({ stopped: true, ... })` with the log tail (once only);
     - `running` / unknown → nothing.
     Idempotent: a job is ingested once; a re-tick never double-reports.
  3. Do NOT dispatch reviews here (that is T27) and do NOT accept anything.
- Out of scope - do NOT touch: src/server.mjs, src/plan.mjs internals, mcp/, src/jev.mjs, UI, the dispatcher.

## Acceptance criteria
- [ ] Tests with fake status files / fake exec: done→verifying (and plan task verifying), failed→failure() once with exit and
      log tail, 0 commits→failure, running→no change, repeated tick→no duplicate, unknown branch→no change.
- [ ] No synchronous child process added (`execFileSync`/`spawnSync`) on the tick path.
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/completion.mjs && node --check src/assessment.mjs
node --test test/completion.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.
Reviewers: codebuddy + muse (high impact).

<!-- agent2mind: agent=codex branch=agent/codex/completion-ingest base=9fd2a43 -->
