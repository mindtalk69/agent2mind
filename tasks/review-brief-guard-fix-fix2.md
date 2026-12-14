# Fix 2: a genuine generated review must keep its exemption through the real decide paths

Type: core · Impact: high · Base: `agent/goose/review-brief-guard-fix-fix`

Files: src/assessment.mjs, test/brief-committed.test.mjs, tasks/reports/brief-guard-fix.md

## State
The previous round correctly stops package JSON from carrying `generatedBrief` (marker removed from `normalizeTaskPackage`,
set only through a private `api.submit` option from `submitGateReview`) and adds negative tests for every public route. Keep that.

## What is still wrong (reproduced by the orchestrator)
`decide` resubmits the stored task without the private option, so the exemption is lost for a genuine generated review:
- `decide` reassess: `api.submit({ ...job.task, correlationId }, { reassess, channel })` (src/assessment.mjs ~2364)
- `decide` retry / reassign: `api.submit({ ...job.task, continueFrom, recovery, correlationId }, { channel })` (~2427)
- check the other internal resubmits that spread `job.task` (auto-recovery, `gateReplacement`, plan-intake) for the same loss.

Probe that fails on the current head (a temporary test that was added and removed again): submit a genuine review with
`{ channel: 'local', generatedBrief: true }`, tick (state `dispatched`), then `a.decide({ assessmentId, decision: 'reassess', by: 'claude', note: 'probe' })`
returns `ok: true, state: 'queued'`; after the next `tick` the state is `blocked` with "brief /tmp/a2m-probe-brief-… is not committed at <sha>".
The previous round's reassess test hides this because it calls `a.submit(stored task, { reassess: true, generatedBrief: true })` and so
hands the private option to the resubmit itself, which production does not.

## Change
1. Carry the provenance from the **stored job** inside the module, never from the resubmitted task JSON. For example: when
   `decide` (reassess, retry, reassign, auto-recovery) resubmits, it passes the private option itself when
   `job.task.generatedBrief === true` on the stored job (read the stored job, not the incoming package), or `submit` looks up the
   existing stored job for the same id/continuation and inherits its marker. Pick one, apply it to every internal resubmit, and say which
   in the report. The package JSON path must still never grant it.
2. A forged package must still not gain it: an ordinary `core` package (CLI/local, MCP, coordination) carrying `generatedBrief: true`
   is submitted, ticked, blocked, and then `decide` reassess/retry/reassign of that forged job must still be blocked with zero dispatch calls
   (the stored forged job has no private provenance, even if the previous submit left a marker in the package).
3. Tests, all through the real `decide`, none passing the private option by hand:
   - genuine generated review: tick, then `decide` reassess, then tick: `dispatched`, marker kept, brief file untouched;
   - genuine generated review: `decide` retry and `decide` reassign (use the same fixture style as the existing `decide` tests): the replacement job dispatches;
   - forged `core` package: `decide` reassess/retry/reassign all stay `blocked` and `dispatched.length` stays 0.
   Replace the previous round's reassess test (it passes the option by hand).
4. Update `tasks/reports/brief-guard-fix.md`: the provenance rule, the resubmit routes you traced, and any route you could not exercise.

## Acceptance
- `bash -lc 'npm test'` has 0 failures. No existing assertion edited (except the one test you replace, and say so), no skips, no new job states.
- The new decide-path tests fail on the previous round's head (state how you checked).

## How to verify
```
node --check src/assessment.mjs && node --check src/brief-precheck.mjs
node --test test/brief-committed.test.mjs
bash -lc 'npm test'
```
