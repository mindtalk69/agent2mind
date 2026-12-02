# RG2-fix2 independent review A — held gate review keeps its parent verifying

- task: `review-gate-held-review-fix2`
- reviewer: `codebuddy/hy3`
- base: `e9409a5`
- head: `4ce08d1` (branch `agent/grok/review-gate-held-review-fix2-r596a32ceedd46561`)
- verdict: **accept**

## Scope and method

Reviewed `git diff e9409a5 4ce08d1` (three files: `src/assessment.mjs`, `test/review-gate.test.mjs`,
`test/reviewer-gate.test.mjs`) against `tasks/review-gate-held-review-fix2.md`, the two original briefs
(`review-gate-held-review.md`, `review-gate-held-review-fix.md`), AGENTS.md §10/"Current direction" and
`.agents/skills/karpathy-guidelines/SKILL.md`. This worktree is on a different branch, so head code was
read with `git show 4ce08d1:<path>` and all tests were run in isolated `/tmp` copies made with
`git archive` — the repository was not modified apart from these two report files. No other review
report for this revision was read.

The diff is surgical: one predicate in the review-gate loop, two assertions in one test, one new import
and four tests plus one setup helper. No new state, timeout, dependency or eligibility change. This
matches the brief's "no other change" rule.

## Lead question 1 — can `pendingHold` strand or prematurely accept a parent?

**Accepted without every review's verdict: no.** `finished` is unchanged
(`src/assessment.mjs:1407`, head), acceptance still requires `!failed.length && reviewJobs.length &&
finished` plus `readVerdicts` success, a clean accept and no reasons
(`src/assessment.mjs:1408-1427`). A held review is not `verifying`, so `finished` is false; removing it
from `failed` only stops the parent from being *returned*, it cannot produce an acceptance. The new
end-to-end test proves both verdicts are still required (`test/reviewer-gate.test.mjs:96-112`).

**Kept `verifying` forever: yes, by explicit design.** If the Orchestrator never decides, the parent
stays `verifying` indefinitely — brief spec 3 ("a held review delays acceptance") and spec 6 ("no new
state, no timeout"). This is a liveness tradeoff the brief chose: the held review still emits its own
`assessment.blocked` with `requires: ['orchestrator-decision']` (`block()` → `report()` at
`src/assessment.mjs:766-767`), so the hold is visible; it is simply no longer a *parent* block.

The named edge cases:

- **Held review later cancelled** — `decide('cancel')` sets state `cancelled`
  (`src/assessment.mjs:1235`), which is not pending and is still in the `failed` list; parent moves to
  `awaiting-orchestrator`. Test `test/reviewer-gate.test.mjs:114` passes at head.
- **Review reassessed into a new run** — review task ids are hashed from the parent `job.id:job.run`
  (`src/review-gate.mjs:45-50`), so a new run cannot reuse an old review or its verdict; the gate
  re-resolves jobs by task id each tick (`src/assessment.mjs:1382-1394`). A re-held run is again
  pending, any other outcome fails. No acceptance without verdicts.
- **Failure on another field** — the only failure field on an assessment job is `job.failure`, written
  at `src/assessment.mjs:1174`; `block()` (`:766-767`) does not write it, and review-worker failure in
  `tick()` uses `report()` at `:1297-1298`. So `review.failure == null` (head `:1404-1405`) checks the
  right field. A worker-failed review is also not pending because it retains `steps.dispatch`.
- **`steps.dispatch` present but `null`** — `== null` intentionally treats `null` and `undefined`
  alike. No code path writes `steps.dispatch = null` on an assessment job: `stage()` at
  `src/assessment.mjs:752-755` always writes an object, and the `null` at `src/plan.mjs:989` is a
  *plan task* field, not a job step. Defensive only; no behavior change.

## Lead question 2 — is "never dispatched" detected on every path?

- **JEV escalate / JEV unavailable** (`src/assessment.mjs:940-942`): `block()` happens before
  `stage(job, 'dispatch', …)` at `:1022`, so there is no dispatch and no failure → pending. Correct,
  and exactly the state the Orchestrator must be able to authorize.
- **Routing blocked**: gate review tasks have `channel: 'local'` and no `planId`
  (`src/review-gate.mjs:66-73`), so the plan-gate/path blocks at `:958`, `:974`, `:985`, `:996`, `:1007`
  are unreachable for them; `local.status === 'blocked'` (`:842-843`) yields state `blocked`, which is
  still in the `failed` list. The one pre-dispatch `awaiting-orchestrator` block that *does* become
  pending is "review implementation attempt is no longer eligible" (`:852`) — see N1.
- **Worker failure** (`:1297-1298`): the review was dispatched, so `steps.dispatch` is present;
  pendingHold is false and the parent is returned. Unchanged test `test/review-gate.test.mjs:293`
  passes verbatim (targeted run: 1/1).
- **Dispatch-unknown follow-up / failed dispatch**: `dispatch-unknown` (`:949`) is in the `failed` list
  directly; a failed dispatch stages `steps.dispatch = {status:'failed'}` (`:1060-1061`), so it is not
  pending either. Both return the parent.

## Lead question 3 — the changed expectation at `test/review-gate.test.mjs:402`

The test's parent-state assertion (`awaiting-orchestrator` → `verifying`, head `:410`) is exactly the
behavior this brief changes. The second assertion was necessarily retargeted from the parent summary
to `s.reviews()[0].summary` (head `:411`) because a verifying parent no longer carries the JEV block
text; the JEV hold is still asserted, and `assert.equal(s.dispatches.length, 0)` is unchanged. On
`e9409a5` this test fails with `actual 'awaiting-orchestrator' / expected 'verifying'` — the right
reason. `:293` is untouched by the diff and passes unchanged.

## Lead question 4 — do the new tests fail on base and cover end to end?

Running the head tests against the base source produced exactly three failures, all for the intended
reason:

1. `reviewer routing still requires JEV acceptance` — `awaiting-orchestrator` instead of `verifying`.
2. `a JEV-held gate review leaves the implementation verifying without a parent block` — same mismatch.
3. `authorizing a held gate review dispatches it and its clean verdict completes the gate` —
   `Hermes held review-…-muse: review implementation attempt is no longer eligible`, review
   `awaiting-orchestrator` instead of `dispatched`.

The cancel and injected-failure guard tests pass on base, as expected for unchanged behavior. Test 2
does cover the full path: authorize → `decide({decision:'authorize'})` → runJob dispatch (no
"no longer eligible" block) → verdict files written → gate accepts parent with `['accept','accept']`
and `acceptedBy: 'hermes (review gate)'`.

## Findings

### S1 — Commit message omits the brief-required explanation of the `:402` change (should-fix)

`test/review-gate.test.mjs:408-411` retargets the JEV-summary assertion from the parent to the held
review and changes the parent expectation; brief spec 5 / RG2-fix spec 2 require this to be explained
in the commit message. Commit `4ce08d1` is boilerplate (agent/branch plus the brief title) and says
nothing about why the assertion moved. The code comment above the assertions mitigates this, and the
behavior is correct, so this is non-blocking — but the explicit requirement was not met.

### N1 — Other pre-dispatch holds also keep the parent verifying and cannot be authorized (note)

`src/assessment.mjs:1404-1405` treats any `awaiting-orchestrator` review with no dispatch and no failure
as pending, including the block at `src/assessment.mjs:852` ("review implementation attempt is no
longer eligible", e.g. a review whose `reviewOf.run`/branch no longer matches the parent). Concrete
scenario: a gate review blocked at `:852` before dispatch has no `steps.jev`, so
`decide('authorize')` at `:1222-1223` rejects it ("nothing to authorize") while the parent remains
`verifying` with no parent-level block until the Orchestrator cancels or reassesses the review. This
follows the brief's stated predicate, but it widens the "keeps parent verifying" set beyond JEV holds;
worth recording as a known tradeoff.

### N2 — The injected failure test does not model the real review-worker-failure shape (note)

`test/reviewer-gate.test.mjs:122-129` writes `failure: {summary:'worker failed'}` onto a review that was
never dispatched. The real path at `src/assessment.mjs:1297-1298` reports
`awaiting-orchestrator` with `steps.dispatch` present and no `job.failure`; that shape is covered only
by the unchanged `test/review-gate.test.mjs:293`. Both shapes currently fail the gate correctly, but
the two tests should not be read as covering each other.

## Checks performed

- `git diff e9409a5 4ce08d1`: 3 files, +122/−3; verified working tree matches base for those files.
- Read head versions of the review-gate loop (`src/assessment.mjs:1346-1439`), `runJob` eligibility
  (`:789-853`), JEV/dispatch/failure/decide paths (`:900-1067`, `:1098-1256`) and
  `src/review-gate.mjs` in full.
- `node --check src/assessment.mjs` at head → clean.
- `node --test test/reviewer-gate.test.mjs test/review-gate.test.mjs test/assessment-supervisor.test.mjs`
  at head → **105 tests, 105 pass, 0 fail**.
- `npm test` at head → **1627 tests, 1627 pass, 0 fail**.
- Targeted at head: `review worker failure returns implementation…` → 1/1; the four new RG2 tests → 4/4.
- Same focused suite with head tests against base source → **102 pass, 3 fail**, failures listed above.
- `gate-push -C <repo> tasks/review-gate-held-review-fix2.md e9409a5 4ce08d1` →
  `{"verdict":"accept","failed":"","asked":"tests","criteria":{"tests":0.86}}`.

## Unverified

- No live Orchestrator/JEV integration run (no servers on 7317/7417, no external network); all
  conclusions come from the code and the hermetic test harness.
- Multiple simultaneously held reviews and a held review combined with another failing review were
  not exercised in a test; the conclusion is from the `failed`/`finished` predicates only.
- An actual assessment with literal `steps.dispatch: null`, and a review reassessed into a new run,
  were reasoned from code (`src/assessment.mjs:752-755`, `src/review-gate.mjs:45-50`,
  `src/assessment.mjs:313-341`) but not executed.
- The real store under `~/.config/agent2mind/` was not inspected (out of scope).
