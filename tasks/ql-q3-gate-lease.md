# Task: quality gate: a cross-process lease, real git errors, and a re-run decision (Q3 fix)

Type: core

## Goal
Q3's gate (merged) failed on its first live tasks. R3 and the Q3 follow-up were both held with
`quality gate error: setup: cannot resolve reviewed implementation commit`. Run once in a single
process, the same gate passes on R3 (all four rungs; 2397 → 2410 tests).

**Cause:** two services run a supervisor on the same assessment store: 7317 (system) and 7417
(user unit, the Orca plugin). The job history shows `qualityGate: running` written at 11:54:01
and again at 11:54:03. The second process sees `running` with no live promise in **its own** Map,
applies the "re-run after a restart" rule, and starts a second gate on the same job. The two runs
collide, and the failure is recorded with rung `setup` and `ms: 0`.

Change:
1. **Lease.** The `running` record carries `lease: { owner, until }`, where `owner` is
   `${os.hostname()}:${process.pid}:${instanceId}` (a random id per `createAssessor`) and `until` is
   `now + config.timeoutMs * 4 + 60_000`.
   - A process starts or re-runs the gate only when there is no `qualityGate`, or the status is
     `running` and the lease has expired, or the owner is itself with no live promise.
   - Both writes use `ifCurrent`, as today. A lost race means the process does nothing.
   - The result write keeps the existing check (same run, same running record).
2. **Real errors.** `reviewedRefsFor` (`src/review-gate.mjs:13`) wraps exec failures and non-hash
   output in one error whose message keeps git's exit code and the last stderr or stdout line, for
   example `cannot resolve reviewed implementation commit: git rev-parse exited 128: fatal: ...`.
   Keep the existing message as the prefix; existing tests match on it.
3. **Re-run decision.** A new `assessment_decide` decision, `regate`, valid only when the job is
   `awaiting-orchestrator` because of a failed quality gate (`steps.qualityGate.status === 'failed'`).
   It removes `steps.qualityGate`, returns the job to `verifying` (the same run, so no new dispatch),
   and records `orchestrator.decision regate` with the note. Any other state returns
   `{ ok: false, error: 'regate requires a failed quality gate hold' }`. Add it to the decision
   list the MCP tool advertises (`mcp/capabilities.mjs`, if it lists decisions).

Tests (new file `test/quality-gate-lease.test.mjs`; never edit existing assertions):
- two assessors sharing one store tick the same verifying job; `runQualityGate` is called **once**;
- an expired lease from another owner is taken over, and a live one is not;
- `reviewedRefsFor` with an exec that fails with code 128 and stderr `fatal: bad ref` gives a
  message containing both;
- `regate` on a failed-gate hold returns the job to `verifying` with no `qualityGate`, and the next
  tick runs the gate again without dispatching;
- `regate` on any other hold is refused.

Files:
- src/assessment.mjs
- src/review-gate.mjs
- mcp/capabilities.mjs
- test/quality-gate-lease.test.mjs

## Context
- Skills to load: none.
- `test/quality-gate.test.mjs` is being changed by another task (`ql-q3-followup-b`). Do not touch
  it; put your tests in the new file.
- Never run a real suite in a test. Never use the real `~/.config`.
- Run `npm test` before reporting.
- The quality ladder is paused in agent2mind's `fleet.json` while this lands. Do not change that.

## Classification and review
- Required capabilities: core; Node ≥20.
- Complexity: moderate. Impact: high (every gated task; a new decision).
- Review: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: main.

## Acceptance criteria
- [ ] The five tests pass. `git diff main -- test/` adds only the new file.
- [ ] `npm test` gives 0 fail. Report the counts.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/review-gate.mjs && node --check mcp/capabilities.mjs
node --test test/quality-gate-lease.test.mjs test/quality-gate.test.mjs test/review-gate.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
