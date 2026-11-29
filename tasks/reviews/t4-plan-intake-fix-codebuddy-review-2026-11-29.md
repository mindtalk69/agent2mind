# Independent review — codex t4-plan-intake-fix (round 2)

- task: t4-plan-intake-fix
- reviewer: codebuddy/hy3
- base: `5d3224b` · head: `dd2e044`
- cumulative base: `c481399` (from `/srv/orca/briefs/agent2mind/codex-t4-plan-intake.base`)
- brief: `tasks/agent-codex-t4-plan-intake.md` (committed on main)
- verdict: **accept** (0 blocking, 0 should-fix, 2 notes)

## Scope and diff inspected

`git diff --name-status 5d3224b dd2e044` shows exactly two modifications, both on the
brief's `Files:` allowlist:

- `src/plan-intake.mjs` (+28 / −12 lines in the fix round)
- `test/plan-intake.test.mjs` (+55 / −4 lines in the fix round)

`git diff --name-status c481399 dd2e044` shows only the two corresponding new files
(137 + 242 lines cumulative). No file outside the allowlist was touched in either
diff — `src/plan.mjs`, `src/assessment.mjs`, `src/cli.mjs` and every other file are
unchanged. Per the review constraints I wrote only the two report files.

### What the fix changes

`checkPlanTasks` (`src/plan-intake.mjs:9-27`) now builds a `planTaskId → active job`
map keyed across **all** revisions (previously dedupe required
`planId + planTaskId + planRevision` to match). Two behaviors are preserved/added:

- a job from the *current* revision makes the task disappear from `checkPlanTasks`
  output entirely (`src/plan-intake.mjs:24`) — the original "silent skip";
- a job from a *different* revision is kept in the output with `activeJob` attached
  (`src/plan-intake.mjs:14-17`), so `submitReadyPlanTasks` emits a `skipped` entry
  with a `previous attempt still active (<id>, <state>, r<rev>)` reason
  (`src/plan-intake.mjs:111-115`) and never packages/submits that task.

`readyPlanTasks` filters on `!activeJob` (`src/plan-intake.mjs:31`), so any non-final
job for the same `planId + planTaskId` now blocks readiness regardless of revision.
`FINAL_JOB_STATES` is unchanged (`accepted`/`cancelled`/`superseded`,
`src/plan-intake.mjs:7`). The brief-file, packaging, gate-delegation and error-path
code is untouched.

## Checks performed (actual output)

| Command | Result |
|---|---|
| `node --check src/plan-intake.mjs` | exit 0 (`CHECK_OK`) |
| `node --test test/plan-intake.test.mjs` | 15 tests (12 top-level + 3 subtests), 15 pass, 0 fail, 0 skipped (248 ms) |
| `npm test` | 1411 tests, 1411 pass, 0 fail, 0 skipped (44.4 s) |

Additional read-only probes against the real modules (temp dirs; fake `submit`;
nothing written outside `/tmp`):

- **Cross-revision state matrix.** For each of the 13 `JOB_STATES` values
  (`src/assessment.mjs:57`), a synthetic r1 job was set to that state and
  `readyPlanTasks(r2plan, store.list())` was called. Only `accepted`,
  `cancelled` and `superseded` released r2; all ten non-final states — including
  `blocked`, `needs-clarification`, `awaiting-orchestrator`, `dispatch-unknown`,
  `dispatched` and `verifying` — held it. This closes round-1 codebuddy S1 and
  muse N1 (an r1 `dispatched`/`verifying`/`awaiting-retry` job no longer leaves a
  second live job when r2 is authorized) and adds the test coverage S1 asked for.
- **Same-revision silent skip.** With an active r1 job and the r1 plan current,
  `submitReadyPlanTasks` returned `{ submitted: [], skipped: [] }` — no reason
  entry, matching the brief's "as before" requirement. With r2 current, the same
  job produced exactly one skip entry naming the r1 job id, its state and `r1`.
- **Release on final states.** For each of `cancelled`, `superseded`, `accepted`:
  r1 `dispatched` blocked r2 (`readyPlanTasks` returned `[]`, `run()` submitted
  nothing); after marking r1 final, `readyPlanTasks` returned the r2 task and
  `run()` submitted exactly one new job whose `planRevision === 2`.
- **Multi-revision and precedence.** With r1 `dispatched` + a synthetic r2
  `verifying` job and r3 current, intake submitted nothing and reported the r2
  job in the reason — the "prefer another revision" rule
  (`src/plan-intake.mjs:15`) selects the cross-revision job as intended.
- **Keying.** Jobs with a different `planTaskId` or a different `planId` do not
  block; only the `planId + planTaskId` pair matters.
- **`dispatchGate` purity.** Calling `dispatchGate(plan, { taskId })` did not
  mutate the plan object, so the extra gate evaluation for held tasks is safe.
- **No other callers.** `grep` over `src/` found no importer of
  `checkPlanTasks`/`readyPlanTasks`/`submitReadyPlanTasks`/`planTaskPackage` outside
  the two allowlisted files, so the return-shape change from `{task, gate}` to
  `{task, activeJob, gate}` cannot break another module today.

## Findings

### N1 — note — a gate-blocked task with a cross-revision active job emits no skip reason (`src/plan-intake.mjs:110`)

`submitReadyPlanTasks` evaluates the dispatch gate before checking `activeJob`:
`if (!gate.dispatch && gate.blockers[0]?.code !== 'task-brief-incomplete') continue;`.
A task held by an earlier revision's job *and* failing the gate for another reason
therefore leaves no `skipped` entry at all. Concrete scenario (verified by probe):
r1's job for task B is `dispatched`; r2 authorizes B with `dependsOn: ['A']` where
A is still `queued`, so `dispatchGate` returns `dependency-pending`. `run()`
submitted A and returned `skipped: []` — B was neither submitted nor explained.
Non-blocking: B is legitimately not dispatchable and the pre-fix code already
silently skipped gate-blocked tasks, so this is an observability gap in the new
skip-reason path, not a resubmission or correctness defect. If the orchestrator
needs a complete "held" report, move the `activeJob` check ahead of the gate check.

### N2 — note — a stuck non-final job is now a hard gate on the next revision (`src/plan-intake.mjs:31`)

By design, any non-final job for `planId + planTaskId` blocks the new revision
until it reaches `accepted`/`cancelled`/`superseded`. Concrete scenario: an r1
worker is `dispatched` but never reports back; r2 can never be dispatched from
intake until some other actor cancels or accepts the r1 job. This is exactly the
lead's stated requirement ("r1 dispatched blocks r2 and r2 goes once r1 is
cancelled/superseded/accepted"), recorded here as an operational consequence:
the future supervisor-tick wiring must own finalizing the old job. Not a defect
in this diff, and the intake module itself is forbidden from cancelling workers.

## Karpathy-guidelines check (AGENTS.md rule 10)

- **Think before coding:** the dedupe change keeps gate/dependency decisions in
  `dispatchGate` and states its revision-preference assumption in a comment rather
  than restating policy. Good.
- **Simplicity first:** the fix is a 28-line rework of one helper plus targeted
  tests; no new configuration, no speculative abstraction. Good.
- **Surgical changes:** only the two allowlisted files changed; no adjacent-code
  cleanup, no edits to `plan.mjs`/`assessment.mjs`/`cli.mjs`. Good.
- **Goal-driven execution:** both new tests encode the round-1 defects as
  regressions, and all three brief verify commands plus `npm test` were run green.
  Good.

## Areas not verified

- **Future integration.** `plan-intake.mjs` is not wired into the `assessment.mjs`
  tick in this diff (out of scope), so end-to-end intake-from-tick behavior and the
  ESM import graph after wiring were not executed.
- **Live dispatch / services.** Per constraints no servers on 7317/7417 and no
  external network; every submission used a fake `submit` with temp stores. Real
  Hermes dispatch, lane eligibility and JEV were not exercised.
- **Two-process concurrency.** The brief's link-publish-once behavior was checked in
  round 1 (EEXIST shape and differing-content rejection) and is unchanged here; a
  genuine simultaneous two-process race was not stress-tested.
- **gate-push.** Not run (no tool/network in this review); scope was confirmed by
  direct `git diff --name-status` inspection against the allowlist.
- **Multiple plan revisions coexisting in `planStore`.** `createPlanStore.put`
  overwrites by plan id, so only the latest revision was exercised; a store that
  somehow held two revisions of one id at once was not tested.

## Verdict rationale

Both round-1 defects are closed: cross-revision dedupe now holds any task with a
non-final earlier-revision job, and the failure-held/dispatch states are locked by
tests. Same-revision jobs still skip silently, the skip reason names the other
revision, and r2 is released only when r1 reaches a final state. All verify commands
are green, scope is clean, and the karpathy rules are respected. With no blocking or
should-fix finding, the verdict is **accept**.
