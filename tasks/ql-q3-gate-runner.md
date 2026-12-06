# Task: the gate re-runs verify and the suite on the exact head (quality-ladder Q3)

Type: core

## Goal
Plan `quality-ladder` revision 1, task Q3 (`tasks/quality-ladder.plan.md`). Today the worker
reports its own "How to verify" result, and the gate trusts it. Add ladder rungs 2 and 3, run by
the supervisor itself, before reviewers are selected.

1. **New module `src/quality-gate.mjs`**:
   ```js
   export function qualityConfig(fleet)            // fleet.policy.qualityLadder with defaults
   export async function runQualityGate({ repoRoot, base, head, target, verify, config, exec, tmpDir, timeoutMs })
   ```
   - `qualityConfig` returns `{ enabled, suite, testCountPattern, timeoutMs }`.
     - Defaults: `enabled: true`; `suite: 'npm test'` when `package.json` has a test script, else
       `cargo test --workspace` when `Cargo.toml` exists, else `null`;
       `testCountPattern: '^# tests (\\d+)$|test result: ok\\. (\\d+) passed'`;
       `timeoutMs: 1_200_000`.
     - A project overrides any of these in `fleet.json` `policy.qualityLadder`.
   - `runQualityGate` uses temporary git worktrees under `tmpDir` (default: `os.tmpdir()`), and
     always removes them.
     - **Rung `verify`:** a worktree at `head`. Run the task's `verify` string (`bash -lc`). It
       passes on exit 0.
     - **Rung `suite-head`:** in the same worktree, run `suite`, and parse the test count with
       `testCountPattern` (first capture group present).
     - **Rung `suite-merged`:** a worktree at `target`, then `git merge --no-ff --no-commit <head>`.
       A conflict fails the rung with "conflicts with <target>". Otherwise run `suite` and parse the
       count.
     - **Rung `count`:** run `suite` at `base` too, and parse its count. Fail when the head or
       merged count is lower than the base count. Skip the rung (`skipped: 'no count'`) when no
       count parses.
     - It returns
       `{ ok, rungs: [{ id, ok, skipped?, cmd, exitCode, ms, tail }], counts: { base, head, merged } }`.
       `tail` is the last 40 lines of combined output.
   - `exec` is injectable, so tests never run a real suite.
2. **Hook in `src/assessment.mjs`**, in the `reviewGate:` loop (around line 2262), before
   reviewer selection:
   - If `job.steps.qualityGate` is missing, mark it `{ status: 'running', at }` and start
     `runQualityGate` **without awaiting it inside the loop**. Store the promise in a module-level
     `Map` keyed by job id. On settle, `stage(job, 'qualityGate', { status: 'passed'|'failed', ...result })`.
   - While the status is `running`, skip this job in the loop (`continue`).
   - On `failed`, `block(job, 'quality gate failed: <first failing rung id>: <one-line reason>', ['orchestrator-decision'], 'awaiting-orchestrator', { qualityGate })`.
   - On `passed`, continue to reviewer selection as today.
   - After a restart, a `running` status with no live promise is re-run once.
   - Skip the gate when `qualityConfig(fleet).enabled === false`, or when the task's `taskType`
     is `review` or `research`.
   - Inputs:
     - `base` and `head`: `job.steps.reviewGate`'s refs if present, else `reviewedRefsFor(job)`;
     - `target`: `job.task.base || 'main'`;
     - `verify`: `job.task.verify`.

Files:
- src/quality-gate.mjs
- src/assessment.mjs
- test/quality-gate.test.mjs

## Context
- Skills to load: none.
- Patterns to copy: `reviewedRefsFor` in `src/review-gate.mjs:13` (git exec injection), and the
  `reviewGate:` loop's `stage` and `block` usage (`src/assessment.mjs` around lines 2262–2300).
- Never use the real `~/.config` in tests: set `AGENT2MIND_STATE` to a temp dir before importing,
  as `test/strategy.test.mjs` does with a dynamic import. A static import of `assessment.mjs` in a
  test leaked writes into the real `env.sh` on 2026-12-06.

## Scope
- In scope: the change above, plus `test/quality-gate.test.mjs` with a temporary git repo and a fake
  `exec`:
  - all rungs pass;
  - verify fails;
  - a merge conflict fails `suite-merged`;
  - the count drops from 10 to 9 and fails `count`;
  - a missing count gives `skipped`;
  - worktrees are removed after both success and failure;
  - `qualityConfig` defaults and overrides;
  - the supervisor hook: `running` skips the job, `failed` blocks with the rung reason, `passed`
    proceeds to reviewers, and research and review tasks skip the gate.
- Out of scope - do NOT touch: `src/review-gate.mjs`, the JEV block, static and security rungs (Q4),
  flake handling (Q5), existing assertions.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20; git.
- Complexity and ambiguity: moderate to high (asynchronous gate inside the supervisor loop).
- Incorrect-result impact: high. A gate bug blocks every merge, or lets a failing head through.
- Review depth: high-impact. An independent reviewer through Hermes, plus an orchestrator line
  review.
- Base: main **after Q1 merges** (Q1 also edits `src/assessment.mjs`; never run both at once).

## Acceptance criteria
- [ ] The new tests pass. `npm test` gives 0 fail on the branch, and also when merged onto current
      main locally (do not push or merge). Report both counts.
- [ ] `~/.config/agent2mind/env.sh` is unchanged by your test runs (`wc -l` before and after).

## How to verify
```bash
node --check src/quality-gate.mjs && node --check src/assessment.mjs
node --test test/quality-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors. Nothing may block the supervisor loop on a suite run.
