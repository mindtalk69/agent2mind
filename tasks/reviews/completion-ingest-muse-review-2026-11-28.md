# Review: completion-ingest (codex, cb3dd4e over 64eae64)

- reviewer: muse/muse-spark-1.3, 2026-11-28
- brief: `tasks/agent-codex-completion-ingest.md` (committed on main)
- scope: read-only review; wrote only this file and the verdict JSON
- verdict: **accept** — no blocking findings

## What was reviewed

`git diff 64eae64 cb3dd4e`: 3 files, +293/−3, all inside the brief's Files list
(`src/completion.mjs` new, `src/assessment.mjs`, `test/completion.test.mjs`).
No implementation file touched by this review.

## Against the brief

- `readRunStatus` matches the spec: `{ state, exit, commits, finished, logTail }`
  or `null` when unknown; async `git worktree list --porcelain -z` with injected
  `exec`; exact `branch refs/heads/<branch>` match (prefix `codex/parser` correctly
  does not match `agent/codex/parser`); log tail bounded to 16 KB / last 100 lines.
- Tick mapping is exactly as specified: `done` + exit 0 + commits > 0 →
  job `verifying` + plan `markVerifying` + one `worker.done` event; `done` with
  0 commits (the codebuddy-429 shape: `state=done exit=0 commits=0`), `failed`,
  `setup-failed` → `api.failure({ stopped: true, ... })` with log tail, once only;
  `running` / unknown → no change.
- `timeout` is also treated as failure. This is not scope creep: the dispatcher
  itself writes `state=timeout` for rc 124/137
  (`/usr/local/bin/agent-dispatch` lines ~174-176), so the branch is reachable
  production behavior, and it flows into the existing classify/recover path.
- Idempotency holds across ticks, assessor instances, and concurrent supervisors:
  `claimCompletion` is a single locked store write that refuses when the job is not
  `dispatched`, already has `steps.completion`, or the run/branch does not match;
  the completion marker is written *before* reporting, so the failure path cannot
  double-report while `failure()` awaits JEV (the lease comment ~236 mechanism).
  Covered by the repeated-tick, fresh-instance, and `Promise.all(tick, tick)` tests.
- No sync child process on the tick path: `completion.mjs` uses promisified async
  `execFile`; the `spawnSync` at `src/assessment.mjs:487` predates this diff
  (dispatch `runJob` path, untouched).
- Lead-note interactions confirmed by inspection: ingestion runs before the T0
  recovery-drain section so a newly recorded failure is eligible for T19 scheduled
  recovery on the next pass; `api.failure` already feeds `classifyFailure` from the
  passed `log`/`exitCode`/`commits`, so a 429 log tail classifies as `rate_limit`
  through the unchanged path; `decide` accept guards untouched; no review dispatch
  (`dispatch.requested` asserted absent) and no accept added (T27 respected).
- Plan guards: stale revision / replaced attempt / cancelled plan all block the
  `markVerifying` transition and hold the job as `awaiting-orchestrator` without
  emitting `worker.done`; matches the `markVerifying(plan, { taskId, at })`
  signature in `src/plan.mjs:993`.
- Karpathy (AGENTS.md rule 10): minimal (46-line module, no new abstraction),
  surgical (only the 3 brief-listed files, no adjacent refactors), goal-driven
  (15 focused tests, one per acceptance bullet including stale-plan variants).

## Notes (non-blocking)

- N1 — `readRunStatus` reads the `.agent.log` tail even for `running` jobs, whose
  status the tick then ignores. Harmless (bounded 16 KB read) but wasted I/O on
  every tick per active worker; a future tick could skip the log read for
  non-terminal states. Not worth a rework round on its own.
- N2 — `parseStatus` splits each field on every `=` and keeps the first value;
  fine for the dispatcher's `key=value` single-line format (values contain no
  `=`), but a value containing `=` would be silently truncated rather than
  rejected. Same class as N1: cosmetic robustness, not a behavior bug.

## Checks performed

- `node --check src/completion.mjs && node --check src/assessment.mjs` — pass
- `node --test test/completion.test.mjs` — 15/15 pass
- `npm test` — 1146/1147 pass; the single failure is
  `test/scan-async.test.mjs` "server stays responsive during cold/refresh scans"
  (`cold cheap route waited for a child process`), a timing-sensitive scan test
  unrelated to this diff; it passes 6/6 in isolation
  (`node --test test/scan-async.test.mjs`), i.e. a load flake, not a regression
- `grep` for `execFileSync|spawnSync|execSync` additions, `dispatch.requested`,
  and `decide`/accept-path changes — none added by this diff

## Not verified

- Live end-to-end ingestion against real `agent-dispatch` worktrees (covered by
  fake-exec/fake-status tests only; no servers started per review constraints).
- Concurrent-supervisor race on the `done → verifying` branch specifically (the
  overlapping-tick test exercises the failure branch; the done branch shares the
  identical `claimCompletion` gate, verified by inspection only).
- Full-suite green on a quieter machine (the one unrelated scan-async timing flake
  above; everything touching this change is green).
