# Independent review B — RG2 held gate review fix2

**Verdict: ACCEPT**

- Branch: `agent/grok/review-gate-held-review-fix2-r596a32ceedd46561`
- Base: `e9409a5`
- Head: `4ce08d136f36200220d7eef258e480fcf5ea438e`
- Brief: `tasks/review-gate-held-review-fix2.md`, with the original RG2 and RG2-fix briefs
- Impact: high; review depth included the complete gate loop, review authorization/dispatch, completion ingestion, cancellation and reassessment paths

No blocking or should-fix findings. The change is limited to the three files allowed by the brief and implements the requested behavior without changing the acceptance rule.

## Findings

### B1 — The commit message omits the required rationale for the changed expectation (note)

`test/review-gate.test.mjs:408-411` correctly changes only the parent-state and JEV-summary assertions, and the inline comment explains why. However, the brief also explicitly requires that explanation in the commit message. `git show -s --format=full 4ce08d1` contains only the generated branch/task lines. A reader inspecting commit history alone therefore does not get the required rationale for reversing the parent-state expectation. This does not affect runtime behavior or test coverage.

## Lead questions

### 1. Can `pendingHold` strand or improperly accept the parent?

It cannot accept the parent while any review is held. At `src/assessment.mjs:1408-1409`, verdict reading and acceptance still require every review to be `verifying`; an `awaiting-orchestrator` review makes `finished` false regardless of `pendingHold`.

The state scenarios resolve as follows:

- **Orchestrator never decides:** the parent remains `verifying` indefinitely. This is the brief's intentional wait, not an automatic acceptance or silent loss: the review already has its own high-severity hold report, and the brief explicitly prohibits adding a timeout.
- **Held review is cancelled:** `decide(cancel)` sets `cancelled` (`src/assessment.mjs:1235`), which remains in `failed`; the next gate pass moves the parent to `awaiting-orchestrator`. The new regression at `test/reviewer-gate.test.mjs:114-120` covers this.
- **Held review is reassessed:** reassessment resubmits the unchanged task (`src/assessment.mjs:1236`). The deterministic assessment id is retained with an incremented run and fresh steps (`src/assessment.mjs:329-339`), so the gate's existing job reference follows the new run. A queued/running replacement is neither failed nor finished, and the parent continues waiting.
- **Failure not stored in `job.failure`:** the real review-worker failure path at `src/assessment.mjs:1297-1298` writes only the state/summary, not `job.failure`, but the acknowledged dispatch remains in `steps.dispatch`. Thus `pendingHold` is false and the parent is returned to the Orchestrator. Dispatch failures likewise retain a non-null dispatch stage (`src/assessment.mjs:1060-1061`).
- **`steps.dispatch` present but `null`:** the loose `== null` check treats this as never dispatched. With no `job.failure`, such a held review remains pending and still cannot auto-accept its parent. No writer in this module produces `dispatch: null`: jobs start with `steps: {}` and `stage()` writes dispatch objects. This is broader than the brief's literal word “absent,” but no internal failure path reaches that shape.

### 2. Is “never dispatched” detected across hold and failure paths?

- **JEV escalate or unavailable:** both converge at `src/assessment.mjs:940-943`, before the dispatch stage is written at `:1022`. They have no dispatch and no failure, so both are pending and leave the parent eligible for authorization.
- **Local routing blocked:** `src/assessment.mjs:842-843` uses state `blocked`, not `awaiting-orchestrator`; it remains in the gate's `failed` list. Other pre-dispatch Orchestrator holds have no dispatch and wait without allowing acceptance.
- **Worker failure after dispatch:** `src/assessment.mjs:1297-1298` is `awaiting-orchestrator` with a retained dispatch object, so it fails the parent even though `job.failure` is absent. Existing test `test/review-gate.test.mjs:293-302` passes unchanged.
- **Dispatch-unknown follow-up:** restart recovery returns `dispatch-unknown` at `src/assessment.mjs:947-949`; that state remains independently listed as failed. A failed dispatch also has a non-null dispatch stage and therefore fails rather than becoming a pending hold.

### 3. Changed expectation and unchanged worker-failure control

The diff at `test/review-gate.test.mjs:402-412` preserves the zero-dispatch assertion and changes only the two assertions affected by RG2: the parent now stays `verifying`, and the JEV evidence is checked on the held review rather than the parent. This is exactly the behavior changed by the brief. The inline rationale is correct; B1 records only the missing commit-message rationale.

`test/review-gate.test.mjs:293-302` has no diff and passed in the focused run. Its real worker-failure setup is important because it covers the summary-only failure path described above.

### 4. Regression quality and end-to-end coverage

The four new tests share a realistic two-reviewer setup: one reviewer dispatches and produces a clean verdict while the other is held by JEV before dispatch.

I ran the new test file against an `e9409a5` source archive without changing either checkout's implementation files. The two new behavior tests failed for the intended reasons:

- The hold test got parent state `awaiting-orchestrator` instead of `verifying`.
- The authorize/dispatch/accept test failed with `review implementation attempt is no longer eligible`, leaving the review `awaiting-orchestrator` instead of `dispatched`.
- The cancellation and explicit-failure controls passed on the base, as expected for unchanged behavior.

At the reviewed head, `test/reviewer-gate.test.mjs:96-112` exercises the full authorize → queued run → dispatch → completed clean verdict → parent acceptance path through the real assessor methods and verdict reader. It also checks both recorded verdicts and `acceptedBy: hermes (review gate)`.

## Checks performed

- `git diff e9409a5 4ce08d1`: only `src/assessment.mjs`, `test/review-gate.test.mjs`, and `test/reviewer-gate.test.mjs`; 122 insertions and 3 deletions.
- `node --check src/assessment.mjs`: passed on the clean reviewed worktree at `4ce08d1`.
- `node --test test/reviewer-gate.test.mjs test/review-gate.test.mjs test/assessment-supervisor.test.mjs`: **105/105 passed**, 0 failed.
- `npm test`: **1627/1627 passed**, 0 failed, 0 skipped.
- Base negative control using `e9409a5` source plus the new tests: **2 intended failures, 2 unchanged controls passed**.
- `gate-push ... e9409a5 4ce08d1 --dry`: `dry-ok`; offline scope/deleted-test/skip checks passed, with the `tests` question routed. The lead-reported full `gate-push` result was **accept**.
- Reviewed worktree was clean before verification and remained clean afterward.

## Unverified areas

- The full `gate-push` model call was not rerun because this review forbids external network access; only its offline stage was independently run. The lead's accept result is reported as supplied evidence, not as my live JEV result.
- No live dispatcher, worker process, or running service was exercised; end-to-end evidence uses the assessor's real state transitions with test dispatch/status adapters.
- JEV-unavailable, reassessment, and explicit `dispatch: null` records were traced statically rather than through additional runtime-only test modifications. No internal writer for `dispatch: null` was found.
