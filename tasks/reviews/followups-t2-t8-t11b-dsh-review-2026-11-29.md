# Independent review: T2/T8/T11b follow-ups — base c481399, head 6a3df21

Verdict: **accept**. No blocking findings. Three notes (N1–N3); none requires a change before merge.

## Classification and scope

- Reviewer: dsh/deepseek-flash. Read-only review; only this report and its verdict JSON were
  written. No implementation file touched, no server started on 7317/7417, no external network.
- Brief: `tasks/agent-codex-followups-t2-t8-t11b.md` (committed on main at `c481399`).
- Base `c481399`, head `6a3df21` (single commit `6a3df21`, `agent(codex):
  agent/codex/followups-t2-t8-t11b`).
- `git diff --stat c481399 6a3df21`: 6 files, +79/−13. `--name-only` is exactly the brief's
  `Files:` allowlist: `src/plan.mjs`, `src/task-type-lint.mjs`, `src/capability-registry.mjs`,
  `test/reviewer-gate.test.mjs`, `test/task-type-lint.test.mjs`, `test/capability-registry.test.mjs`.
  No `src/assessment.mjs` change (explicitly out of scope), no package/lockfile change, no new
  dependency, no secret.
- `git diff --check c481399 6a3df21` clean. `git status` clean before and after the review.
- AGENTS.md "Current direction" rule 10 / `.agents/skills/karpathy-guidelines/SKILL.md`: the diff is
  surgical (one helper expression, one reset branch, one lint rule), adds no abstraction or
  configuration, and every changed line maps to one of the four briefed items.

## What the change does (brief conformance)

1. **T2 dsh N3 — requeue the previous attempt's review task.** `markDispatched` now looks up the
   existing `review:<id>` task and, only for `origin === 'reviewer-gate'`, sets `state = 'queued'`
   and clears `dispatch`, `result` and `reviewer` (`src/plan.mjs:977-992`). This matches the brief's
   required test: mandatory routine `T1`, attempt 1 reviewed and `review:T1` accepted, retry →
   `review:T1` is queued again (`test/reviewer-gate.test.mjs:73-94`).
2. **T8 codebuddy N1 — no mismatch for review work.** After emitting the unknown-type finding,
   `lintTaskTypes` skips the file-implied mismatch when any declared type is `review`
   (`src/task-type-lint.mjs:50`). This exempts review tasks writing `*.md` reports from the `docs`
   implication, as briefed (`test/task-type-lint.test.mjs:55-60`).
3. **T8 codebuddy N2 — one unknown finding per task.** Unknown declared values are collected and
   emitted once with all names in the detail (`src/task-type-lint.mjs:40-49`), instead of one
   finding per unknown value (`test/task-type-lint.test.mjs:29-35`).
4. **T11b dsh N1 — staleness needs no fresh supporting origin.** `resolveField` now computes
   `supportExpiry` from the non-stale agreeing origins and takes the latest expiry; the field is
   stale only when no non-stale origin remains fresh (`src/capability-registry.mjs:115-119`). The
   new test covers `[stale 68, fresh 68]` in either order, `[expired 68, fresh 68]` in either order,
   `[stale 68]` alone and `[expired 68]` alone (`test/capability-registry.test.mjs:55-72`).
5. **Tests.** All four required regression tests fail against the base source and pass on head
   (red check below), and the existing tests are unchanged apart from the added imports/cases.

## Findings

### N1 — field expiry now follows the longest-lived fresh agreeing origin (note)

`src/capability-registry.mjs:116-117`. Before this change, a field's `expiresAt` was the earliest
expiry among the distinct origins; now it is the latest expiry among the non-stale ones (falling back
to the earliest for conflicts/all-stale/empty). Concrete scenario: two fresh independent origins
both report `modelgrep_coding_composite = 68`, one fetched 23 h ago (`expiresAt` in 1 h) and one
fetched 1 h ago (`expiresAt` in 23 h). At +2 h the shorter-lived source has expired, but the field
is now `freshness: "fresh"` with `expiresAt` 23 h out; the previous code labelled the field stale
from the earliest expiry. Downstream, `adviseWorkers` therefore keeps the full composite points
(`src/capability-registry.mjs:555`: `benchmark.stale ? 0.5 : 1`) instead of halving them, and
`describeWorker`/`catalogChecks` no longer report the field stale.

This follows the brief's general rule ("a field is stale only when no fresh independent origin
supports the chosen value") and does not hide the shorter source's provenance: every observation
still carries its own `expiresAt` (`src/capability-registry.mjs:74`). The required tests do not pin
the two-fresh-source case or the `adviseWorkers` halving, so a future source with a different
expiry policy should add that case. Not blocking.

### N2 — a running `review:<id>` job is orphaned by the requeue, not cancelled (note)

`src/plan.mjs:987-992`. If attempt 1's `review:<id>` plan task is already `dispatched`/`running`
when the implementation is retried, the reset clears its `dispatch` without stopping the running
review assessment job. The old job cannot corrupt the requeued task: when it completes,
`src/assessment.mjs:1145` compares `task.dispatch?.attemptId` with the job id, sees `null` after the
reset, and blocks the job as `stale-attempt` → `awaiting-orchestrator`; it does not record the stale
verdict. The separate assessment review-gate job is keyed to the parent attempt
(`src/review-gate.mjs:39-43`); if it has not started, `src/assessment.mjs:748-752` blocks it when the
parent leaves `verifying`, and if it is already running its verdict is never consumed because the
gate loop only reads verdicts for a `verifying` parent (`src/assessment.mjs:1176,1230`), so it also
cannot accept a review for the old attempt. Probe:
dispatch `T1`, `markVerifying`, dispatch `review:T1` with attemptId `old-review-job`, fail `T1`,
authorize retry, re-dispatch `T1` → `review:T1` is `{state:'queued', dispatch:null, result:null,
reviewer:null}` and `dispatchGate(review:T1)` returns `dependency-pending` until `T1` is verifying
again. The trade-off is an orphaned held/verifying job for the previous attempt; cancelling it
belongs to `src/assessment.mjs`, which the brief explicitly excludes. Safe, but worth knowing.

### N3 — the requeue clears only dispatch/result/reviewer, leaving review-task flags (note)

`src/plan.mjs:988-991`. The reset leaves `failure`, `revalidationRequired`, `paused` and
`previousState` on the review task. Probe: a `review:T1` that had failed and been authorized for
recovery (`revalidationRequired: true`) is requeued when `T1` is retried, but the flag survives;
`dispatchGate(plan, {taskId:'review:T1'})` then returns `revalidation-pending` until Hermes records
a revalidation. A `cancelled` review task is likewise resurrected as `queued` (probe: cancelled →
queued after the parent retry). The brief only specifies clearing `dispatch`, `result` and
`reviewer`, and the conservative revalidation gate is recoverable via `recordRevalidation`, so this
is a note rather than a defect in the briefed path; a future tightening could clear `failure` and
`paused` and decide explicitly whether a cancelled review should survive a new attempt.

## Checks performed

| Check | Command / method | Result |
|---|---|---|
| Brief's "How to verify" | `node --check` on the three changed src files, then `node --test test/reviewer-gate.test.mjs test/task-type-lint.test.mjs test/capability-registry.test.mjs` | `node --check` pass; 70 tests, 70 pass, 0 fail |
| Full suite | `npm test` | 1..1400, 1400 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo (~20.8 s), exit 0 |
| Red check (tests are real regressions) | `git archive c481399` into a temp tree, copy the three head test files in, run the same targeted command | 70 tests, 66 pass, **4 fail** — exactly the four new tests: capability-registry fresh-origin, reviewer-gate requeue, task-type-lint aggregate unknown, task-type-lint review mismatch |
| Diff scope | `git diff --stat` / `--name-only` / `--numstat` c481399..6a3df21 | 6 files, +79/−13, all six in the brief allowlist; no `src/assessment.mjs` |
| Hygiene | `git diff --check`; inspect package.json/lockfiles | clean; no dependency, lockfile, secret or generated artifact change |
| T2 behavior | node probe with the real exports (dispatch → verifying → review dispatch → failure → authorize retry → re-dispatch) | `T1` attempt 2, `T1.reviewer` null, `review:T1` queued with dispatch/result/reviewer null; gate waits for `T1` verifying |
| Running-review outcome | static trace plus node probe of the attemptId guard | old plan-linked review job blocks as `stale-attempt`/`awaiting-orchestrator`, not accepted |
| T11b behavior | node probe `buildModelProfile` with two fresh origins (1 h vs 23 h to expiry) | field stays fresh past the shorter expiry and is stale once both expire; conflict/all-stale fallback unchanged |
| T8 behavior | targeted tests plus `node --input-type=module` probes of `lintTaskTypes` | review-typed and capability-review tasks produce `[]`; `deploy` + `infra` on one task produce one blocking finding listing both |
| Skill / direction | read `.agents/skills/karpathy-guidelines/SKILL.md` and AGENTS.md "Current direction" rule 10 | think-first/surgical/simplicity/verify: conforms; no scope creep |

## Areas not verified

- No live orchestrator or Hermes tick was run end-to-end; the running-review outcome was traced
  through `src/assessment.mjs:1145` and `:748-752` and the plan-level functions, not an actual
  worker process.
- The two-fresh-source expiry change was probed at the field level; `adviseWorkers` halving was
  checked by reading `src/capability-registry.mjs:555`, not by a dedicated new test.
- The plan-level `review:<id>` task was not re-dispatched through the full CLI/assessment path;
  the brief's test and the plan functions were used, and the assessment's attemptId guard was read.
- No UI rendering of `expiresAt`/`freshness` was checked; the change is server-side evidence data.
- No external network, live capability refresh, or provider/assessment call was made; the suite is
  hermetic.
- The assessment review gate is independent of the plan-level `review:<id>` task; its live
  end-to-end invalidation on a mid-flight implementation failure was reasoned from code, not run.
