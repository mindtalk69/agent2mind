# Review: assessment loop reliability (codex, branch `agent/codex/assessment-reliability`)

- **Verdict: ACCEPT** (no blocking findings)
- Reviewed: base `34fdd2937cd07fa682fed97f3db64bfe0d9aad95` → head `89396fe86b4cfbc33fbd76759d0c703cca635d19` (base is the head's direct parent; 5 files, +423/−17).
- Reviewer: codebuddy/hy3, independent of implementer. Read-only review; only this report was written.
- Brief provenance: `tasks/agent-codex-assessment-reliability.md` is absent from both this worktree and the head tree. I read it from git history at `f7174c02` (most recent commit containing it), and cross-checked the earlier qwen assignment (`agent-qwen-supervisor-responsive.md`): the two briefs are identical except the agent/branch footer. It is the same brief quoted in the task prompt.

## Root cause and fix, per defect

1. **Stall (T0).** Base `api.tick({ maxRuns = 1 })` ran at most one queued job per 30 s tick, and `startAssessmentSupervisor` dropped overlapping requests (`if (running || stopped) return`). A job queued behind a slow JEV call could wait several minutes. Fix: `tick({ maxRuns = Infinity })` plus a sequential drain over the runnable snapshot (`src/assessment.mjs:908`, `948-957`), a boolean `pending` flag with a `do/while` follow-up loop and non-overlapping `running` guard (`:972-990`), and an exported `kick()` (`:993`). `server.mjs` was not touched, per brief.
2. **Recovery budget off by one (L-B5).** Base `failure()` passed `evidence: { attempts: prior + 1 }` to `planRecovery` and omitted the task's budget, so `planRecovery` saw `attempts >= budget` a failure early (with `maxAttempts: 2`, the second failure returned to the orchestrator). Fix passes `policy: { maxDelegatedRecoveryAttempts: allowed }, evidence: { attempts: prior }` (`src/assessment.mjs:831-836`) so `planRecovery` and the `auto = allowed > 0 && prior < allowed` gate (`:838`) use the same count. `planRecovery`'s signature is unchanged; its count semantics are documented at `src/delegation.mjs:375-382`. Other `planRecovery` callers pass `task.attempts` (`test/coordination.test.mjs`, `test/delegation.test.mjs`), which `attemptsOf` prefers (`src/delegation.mjs:72-75`), so their behaviour is unchanged.
3. **Unguarded accept (L-B4).** Base `decide()` emitted an event and unconditionally saved `state: 'accepted'`. Fix adds allowed-source-state and authority guards, idempotency for already-accepted jobs, and a `decided()` wrapper that emits only when `result.ok && result.job` (`src/assessment.mjs:871-885`, `:896-902`). Existing callers do not break: `src/hermes-cli.mjs:75` supplies `by: valueOf('--by') || 'claude'`; the MCP tool schema requires `by` (`mcp/capabilities.mjs`, `assessment_decide`) and passes it through at `:350`; `src/server.mjs` contains no `decide()` call; the library callers in `test/assessment.test.mjs:287,624-635` pass `by` explicitly. Full suite is green.

## Findings

### Blocking
None.

### Should-fix

- **S-1 — the reviewer verdict reference exists only in the event text, not on the accepted job.** `src/assessment.mjs:880-884`: the accept guard matches `/\breview:\S+\s+accept\b/i` against the free-form `note`, but the saved patch is only `{ state: 'accepted', acceptedAt, lease: null }`. The reference is not persisted on the job and is not checked against any recorded review event (`src/coordination.mjs:29-63` has no review-verdict type to check against).
  **Scenario:** a caller invokes `hermes-cli decide asm-x --decision accept --by hermes --note "review:does-not-exist accept"` on a `dispatched` job. `decide()` returns ok, `store.get('asm-x')` shows `state: 'accepted'` with no `reviewRef`/`note` field, and once the coordination JSONL is rotated there is no on-job evidence of what authorized acceptance. Persisting the matched reference (and `acceptedBy`) on the job would make the guard auditable. Not blocking: the brief defines the mechanism as "`note` must name it", and its own test only asserts `events[0].detail` (`test/assessment-decide-guards.test.mjs:43-46`), so this is within brief scope but stricter than its acceptance test.

### Notes

- **N-1 — `verifying` is an allowed accept state with no production writer in the assessment store.** `src/assessment.mjs:50` adds `verifying` to `JOB_STATES`; `:882` accepts from it. `runJob` ends successful dispatches with `report(job, 'dispatched', …)` (`:760`), and nothing in `src/assessment.mjs` sets an assessment job to `verifying` (`markVerifying` belongs to the separate plan store). **Scenario:** the only practically accepted state is `dispatched`, which means *dispatch acknowledged*, not worker finished or reviewed; `decide('accept')` with `note: 'review:r1 accept'` can mark a just-dispatched, still-running job accepted. Brief explicitly permits `dispatched`/`verifying`, so this is a residual risk, not a deviation.
- **N-2 — `kick()` is fire-and-forget when it coalesces.** `src/assessment.mjs:978-981`, `:993`: calling `kick()` during an active tick sets `pending` and returns an already-resolved promise. **Scenario:** `await supervisor.kick()` returns before the promised follow-up tick runs, so a caller using it as a "tick completed" barrier observes stale state. The brief does not define `kick()`'s return contract; the tests explicitly work around this with `await flush()` (`test/assessment-supervisor.test.mjs:153-160,189-194`).
- **N-3 — the decision event for `retry`/`reassign`/`reassess` now targets the newly submitted job.** `src/assessment.mjs:877`, `:897`, `:902`: `decided()` emits with `result.job`, so `data.assessmentId`, `revision` and `run` are those of the recovery job. Base emitted with the original job at the top of `decide()`. **Scenario:** `decide({ assessmentId: 'asm-x', decision: 'reassign' })` records `orchestrator.decision` against the new job id, not `asm-x`; a consumer correlating the decision with the failed assessment would need the new id. No current consumer reads `data.assessmentId` (grep over `public/`), and no test depends on the old target, so no breakage observed.
- **N-4 — the new `tick()` default widens `hermes-cli tick`.** `src/assessment.mjs:908`; `src/hermes-cli.mjs:57` calls `tick()` with no arguments. **Scenario:** a manual tick that previously ran one queued job now drains all runnable jobs; this matches the brief's drain requirement but is a behaviour change to a documented "one supervisor pass" command (`src/hermes-cli.mjs:17`).

## Checks performed

| Check | Command | Result |
| --- | --- | --- |
| Syntax | `node --check src/assessment.mjs && node --check src/delegation.mjs` | pass (`SYNTAX_OK`) |
| Focused tests (head) | `node --test test/assessment-supervisor.test.mjs test/assessment-recovery-budget.test.mjs test/assessment-decide-guards.test.mjs` | **33 tests, 33 pass, 0 fail** (290 ms) |
| Full suite (head) | `npm test` | **1041 tests, 1041 pass, 0 fail** (53.7 s) |
| Red check (base) | `git archive 34fdd29` into a temp dir, copy the 3 new test files from head, `node --test …` | **33 tests, 8 pass, 25 fail** (232 ms) |

Red/green detail: on base, all three defects have a failing test — accept guards (tests 1-11, 13, 15, 16 fail), budget (tests 17 and 20 fail), supervisor (tests 24-27, 29-33 fail). Tests 12/14/18/19/21/22/23/28 pass on both base and head (they are control/regression anchors, not defect reproductions). On head all 33 pass. Base test counts match the brief's requirement that each defect be covered by a base-failing test.

Lead-note checks: supervisor drain is sequential (`await api.run` in a loop, `src/assessment.mjs:953-956`), so external evidence/JEV calls for one job complete before the next starts; the recheck at `:954` plus `store.claim` (`src/assessment.mjs:221-229`) prevents double-running a job, including a lease acquired by the same owner (test 29). `kick()` coalescing yields exactly one follow-up for multiple kicks and for three timer fires during a running tick (tests 30-31). `maxAttempts: 2` produces two automatic recoveries then `awaiting-orchestrator` with `recovery budget used (2/2)` and no fourth job (test 17). `decide('accept')` rejects all states other than `verifying`/`dispatched`/`accepted`, rejects `hermes*` without a review reference, is idempotent, and emits after save (tests 1-16). Karpathy guidelines (rule 10): changes are surgical (only the 5 brief-listed files; no `server.mjs`), no new dependency or abstraction beyond the small `decided()`/`runnable()` closures, and success criteria are verified with red/green plus full-suite counts.

## Areas not verified

- No server was started; ports 7317/7417 were untouched. No external network calls were made (no live JEV, dispatcher, Artificial Analysis or modelgrep). All verification used the brief's injected fakes.
- No long-running soak with the real 30 s timer and real multi-minute `runJob`; coalescing was verified with mocked timers and a gated fake assessor.
- No true multi-process race against one `jobs.jsonl` with two live supervisor processes. Lease/double-run protection was reviewed statically and with the same-owner lease test, not under concurrent OS processes.
- No end-to-end `hermes-cli` or MCP invocation; caller compatibility was checked by reading `src/hermes-cli.mjs:75`, `mcp/capabilities.mjs:350` and its `assessment_decide` schema, plus the passing library-level suite.
- The exact wording of the brief could not be read from the worktree itself (see provenance above); it was taken from git history, which is byte-identical to the qwen brief apart from the footer.
