# Review: RQ1-N1 — report a worker branch launched during a reassessment

task: orphan-branch-after-reassess | branch `agent/codex/orphan-branch-after-reassess-r2`
head `01c75db`, base `57df251` | brief [tasks/orphan-branch-after-reassess.md](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-orphan-branch-after-reassess-b/tasks/orphan-branch-after-reassess.md)
reviewer: muse (Muse Spark) | verdict: **accept** (no blocking findings)

## What the branch does

Two changes in `src/assessment.mjs`, plus tests in `test/assessment-decide-guards.test.mjs`:

1. **Reassess report** (dispatch-success catch, ~1278-1294): when `acknowledgeDispatchAfterCancel`
   returns `null` and the stored job has a newer `run`, emit exactly one `supervision.report`
   (`to: claude`, `requires: ['orchestrator-decision']`) naming the launched branch, the stale run
   and the current run, then end the stale run as today (rethrow `AssessmentRunStopped`). The
   report call is wrapped in `try/catch` so a notification failure leaves the replacement run in
   control. `store.get` only — no write to the stored job. Cancel/supersede path untouched.
2. **`-run-<n>` branch suffix** (`dispatchBranch`, ~809-816, both callers): every run > 1 gets a
   distinct branch. This is what makes the orphan's completion un-ingestable: `tick()` polls only
   `pending.steps.dispatch.branch` and `claimCompletion` additionally requires
   `completion.branch === job.steps.dispatch.branch` (assessment.mjs:524-528), so the orphan branch
   never matches any live run's stored branch. New test `completion polling ignores the orphaned
   branch after the new run dispatches` pins `polled == [replacement branch]`.

## Checks performed (all observed in a temp worktree at `01c75db`, removed afterwards)

- `node --test test/assessment-decide-guards.test.mjs test/assessment-supervisor.test.mjs`:
  **49/49 pass**.
- `npm test`: **1709/1709 pass**.
- `node --check src/assessment.mjs`: ok.
- `gate-push -C <worktree> tasks/orphan-branch-after-reassess.md 57df251 01c75db`: exit 0,
  `{"verdict":"accept",...,"criteria":{"tests":0.81}}`.
- Read `git diff 57df251 01c75db` in full; traced every `steps.dispatch.branch` use
  (completion ingest 1534/1549, review-gate eligibility 1052-1056, dispatch-unknown message 1184,
  worktree watchers 1830-1836) and `bin/agent-project` (`--branch` is opaque, no name parsing).
- Verified the reassess test asserts the whole spec sentence: one report, `to: claude`,
  `requires: ['orchestrator-decision']`, `data.branch` + `data.run` (stale, injected by `emit()`)
  + `data.currentRun`, detail contains branch / `for run <n>` / `now run <m>`; store file
  byte-identical and `deepEqual` to the replacement; inbox equals the single report.
- Verified the other cancel/supersede/reassess tests are byte-identical to base except the one
  reassess test whose old assertions (`events.length == eventCount`, empty inbox) encoded the bug.

## Scope question (lead): is the `-run-<n>` rename for every run > 1 acceptable?

Acceptable — and effectively required by spec item 3, not just a nice-to-have. Without distinct
branch names the stale run-1 branch and the replacement run-2 branch would be the *same* string,
so `tick()` + `claimCompletion` (which match on the stored branch string) would ingest the
orphan's completion as the replacement run's. A "narrower" run-number check at ingestion is not
possible without new plumbing: the `.agent-status` file `readRunStatus` parses carries no run
number, only the worktree located by branch name. Dependents traced, all safe:

- Completion ingestion / `claimCompletion`: keyed on the stored branch; self-consistent per run.
- Review gate (`reviewOf.base === implementation branch`, assessment.mjs:1055-1056): review tasks
  record the parent's *stored* branch at creation (`review-gate.mjs:70`), so a run-2 parent yields
  a run-2 base; a run-1 review against a reassessed parent is dropped via `verifyingReviewAttempt`
  (run mismatch), as before.
- Recovery suffix (`-r<sha>`): composes after slug, before the new run suffix; run-1 output
  byte-identical to base.
- Fix rounds with `base` = a previous branch: old branch names still exist; the change only names
  *new* branches, renames nothing.
- Worktree cleanup / `agent-project`: branch is an opaque `--branch` string; nothing parses
  `agent/<agent>/<slug>` structure (grep finds no branch-name parsing in `src`, `test`, `bin`).
- Capacity accounting (`activeWork`): file/agent based, branch-free. Expired/capacity-freed/expired
  reassessments each get a collision-free branch — strictly better than reusing run 1's name
  against a possibly still-existing worktree.

## Findings

- N1 (note, src/assessment.mjs:1285): stale-run number in the report comes from `emit()`'s
  automatic `run: job.run` injection, not the explicit data literal (`{branch, currentRun}`); the
  test pins `report.data.run === stale run`. Works, but a future `emit()` change could silently
  move it — consider passing `run: job.run` explicitly in the data literal.
- N2 (note, test/assessment-decide-guards.test.mjs, new polling test): the second test does not
  assert the orphan report is also emitted on that path (it is, via the same catch). Suggestive
  assertion only; the first test already pins the report shape.
- N3 (note): the brief's "still pass unchanged" holds in substance — all sibling tests are
  byte-identical; only the reassess test's assertions changed, necessarily, since its old
  expectations (no report, empty inbox) were the bug.
