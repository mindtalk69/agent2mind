# Independent review: t4-wire-review-rule (codex `a5a49e3` vs base `4e531c1`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `t4-wire-review-rule` (brief `tasks/agent-codex-t4-wire-review-rule.md`, committed on `main` at `4e531c1`)
- **Base:** `4e531c1` (`tasks: T4 wiring + single review rule in the Hermes loop` — adds the brief)
- **Head:** `a5a49e3` (`agent(codex): agent/codex/t4-wire-review-rule`, one commit)
- **Verdict:** **ACCEPT** — no blocking findings. The brief's two objectives are implemented: `submitReadyPlanTasks` now runs once per `tick()` after completion ingestion, reports submitted ids in `triggered` (`plan intake`) and skipped entries in `planIntake.skipped`, the lazy `await import` avoids the `plan-intake → assessment` ESM cycle, `planIntake: false` switches it off, and the review loop now uses the single exported `requiresReview` rule so high-impact + `disabled` is gated and routine + `disabled` is skipped. One should-fix (an unguarded dynamic import can still abort a tick) and two notes (the `advisory` + high-impact cell changed; default-on intake makes some existing tick tests depend on the operator's real plan store). Brief commands and `npm test` are green (56/56 and 1434/1434).
- Read-only review. Only the two report files were written. No implementation file was modified, no server was started on 7317/7417, and no external network was used. All probes used temp directories that were removed.

## Context

Two merged pieces had to be connected in `src/assessment.mjs`:

1. **T4:** `src/plan-intake.mjs` (`submitReadyPlanTasks`) was merged but had no caller, so an authorized plan task still needed a manual `hermes submit`.
2. **T2 follow-up** (dsh N2, codebuddy N1): the review loop (`4e531c1:src/assessment.mjs:1176-1179`) re-encoded the review rule and early-continued on `reviewerPolicy === 'disabled'`, while the plan gate (`src/plan.mjs` `requiresReview`/`effectiveReviewPolicy`) upgrades a high-impact task to `automatic` even under `disabled`/`advisory`. The brief asks one rule to decide both.

The brief's `Files:` allowlist is exactly `src/assessment.mjs`, `src/plan.mjs`, `test/plan-intake-wiring.test.mjs` (new) and `test/review-gate.test.mjs`.

## Scope and diff

- `git diff --stat 4e531c1 a5a49e3` = **4 files, +100/−10**: `src/assessment.mjs` (+18/−6), `src/plan.mjs` (+1/−1), new `test/plan-intake-wiring.test.mjs` (+71), `test/review-gate.test.mjs` (+13/−3).
- `git diff --name-status` = `M src/assessment.mjs`, `M src/plan.mjs`, `A test/plan-intake-wiring.test.mjs`, `M test/review-gate.test.mjs` — all four are in the brief's `Files:` allowlist; no other file is touched.
- `git diff --check` clean; no `package.json`/lockfile change, no new dependency, no secret.
- `src/plan-intake.mjs` is unchanged (the brief's out-of-scope item).

## What changed

1. **`src/assessment.mjs:624`** adds `planIntake: overrides.planIntake ?? true` to `deps`.
2. **`src/assessment.mjs:1178-1188`** runs intake once per tick, after the completion-ingestion loop and before the review loop:

```js
const planIntake = { skipped: [] };
if (deps.planIntake) {
  // Plan intake uses normalizeTaskPackage from this module.
  const { submitReadyPlanTasks } = await import('./plan-intake.mjs');
  const { submitted, skipped } = submitReadyPlanTasks({
    planStore: deps.planStore, store, submit: (pkg, opts) => api.submit(pkg, opts),
    briefDir: path.join(path.dirname(store.file), 'plan-briefs'), now: deps.now
  });
  for (const id of submitted) triggered.push({ id, reason: 'plan intake' });
  planIntake.skipped = skipped;
}
```

   The lazy `await import` inside `tick()` avoids the top-level cycle formed by `plan-intake.mjs:4` importing `normalizeTaskPackage` from `assessment.mjs` (the brief asked the implementer to say which option was chosen; the comment + lazy import do).
3. **`src/assessment.mjs:1192-1195`** replaces the inline rule with `requiresReview(job.task, reviewerPolicy)`; the review-job `taskType` guard and the `!gated && reviewerPolicy !== 'advisory'` skip are kept. `src/plan.mjs:533` only adds `export` to the existing `requiresReview` (no behaviour change in `plan.mjs`).
4. **`src/assessment.mjs:1338`** returns `planIntake` alongside `checkedAt`, `triggered`, `ran`.
5. **Tests:** the new file covers one submission only, a second tick submitting nothing, `planIntake: false`, and a skipped (missing `verify`) task; `test/review-gate.test.mjs` extends the policy matrix, adds `disabled/high`, `advisory/high`, and final-state assertions.

## Lead-note checks

### 1. Intake placement, reporting, cycle avoidance and the switch

- It runs **once per tick, after completions**: the block is after the `for (const pending of store.list())` completion loop and before the review loop (`src/assessment.mjs:1131-1188`), so a completion that reaches `verifying` in this tick is reviewed after intake (intake itself only submits `queued` jobs).
- **Submitted ids** are pushed as `{ id, reason: 'plan intake' }` only for non-duplicate results (`submitReadyPlanTasks` filters `result.duplicate` before pushing, `src/plan-intake.mjs:124-125`); the new test asserts `triggered` is exactly one `plan intake` entry.
- **Skipped** entries are copied into `result.planIntake.skipped`; the test's missing-`verify` case asserts the exact `{ planId, taskId, reason: 'missing: verify' }` row. Brief contents are not logged — reasons are field names / job ids / error messages.
- **ESM cycle:** avoided by the lazy import; the module is cached by Node after the first load.
- **Off switch:** `overrides.planIntake ?? true` means `planIntake: false` disables the whole block; the test proves no job, no `triggered`, and no `plan-briefs` directory are created.
- **Second tick:** `checkPlanTasks` filters an active job of the same revision before `submitReadyPlanTasks` sees it, so the task is neither resubmitted nor reported as skipped; the test asserts `triggered` is empty and the store still has one job.

### 2. Policy × impact × security matrix versus base

Old loop: `continue` on `disabled`; `gated = mandatory || (automatic && (high || security))`; `advisory` reviewed without gating. New loop: `gated = requiresReview(task, reviewerPolicy)`, with `effectiveReviewPolicy` upgrading high-impact under `disabled`/`advisory` to `automatic`.

| policy | impact | security | base review / gate | head review / gate | changed? |
|---|---|---|---|---|---|
| disabled | routine | no | none / n.a. | none / n.a. | no |
| disabled | routine | yes | none / n.a. | none / n.a. | no |
| disabled | high | no/yes | none / n.a. | 2 reviewers / **gated** | **yes (intended)** |
| advisory | routine | no/yes | 1 reviewer / ungated | 1 reviewer / ungated | no |
| advisory | high | no/yes | 2 reviewers / **ungated** | 2 reviewers / **gated** | **yes (N1)** |
| automatic | routine | no | none / n.a. | none / n.a. | no |
| automatic | routine | yes | 2 reviewers / gated | same | no |
| automatic | high | no/yes | 2 reviewers / gated | same | no |
| mandatory | any | any | 1 (routine) / 2 (high, security) gated | same | no |

`origin === 'reviewer-gate'` is also exempt in `requiresReview`, but every reviewer-gate task created by the code is `taskType: 'review'` (`src/plan.mjs:982`, `src/review-gate.mjs:64`), which the loop already skips, so that is not an observable extra cell. **The only cell changes besides high-impact under `disabled` is high-impact under `advisory`, which changes from "reviewed but never gates" to "reviewed and gates" — see N1.**

### 3. Can a plan-intake throw break the tick?

- `submitReadyPlanTasks` itself **never throws**: its whole body is inside `try/catch` (`src/plan-intake.mjs:103-135`), and each task has its own inner `try/catch` (`:116-130`). Probed directly: a `planStore.list()` that throws returns `{submitted: [], skipped: [{planId: null, taskId: null, reason: 'boom'}]}`, and a `null` store returns a skip row instead of throwing.
- **The dynamic import is the exception.** `await import('./plan-intake.mjs')` at `src/assessment.mjs:1181` is outside any `try/catch` and outside `submitReadyPlanTasks`. In a temp `git archive a5a49e3` with `src/plan-intake.mjs` renamed, `tick()` rejected with `ERR_MODULE_NOT_FOUND` before the review loop. In production the supervisor catches the rejection and stores `{ok:false, error}` (`src/assessment.mjs:1463`), so the process survives, but that cycle's review/recovery/event-intake/reassessment/dispatch work is skipped. This is **S1** below.

### 4. gate-push scope escalation on the new test file

`gate-push -C . tasks/agent-codex-t4-wire-review-rule.md 4e531c1 a5a49e3` returns `{"verdict":"escalate","failed":"scope","extra":"test/plan-intake-wiring.test.mjs"}`. This is the lead-identified **known false positive**: the brief's `Files:` list at `tasks/agent-codex-t4-wire-review-rule.md:16` explicitly includes that new test file. No scope violation.

## Verification

| Command | Result |
|---|---|
| `node --check src/assessment.mjs && node --check src/plan.mjs` | pass (exit 0) |
| `node --test test/plan-intake-wiring.test.mjs test/review-gate.test.mjs` | **`1..56`, tests 56, pass 56, fail 0**, ~0.93 s |
| `grep -n "reviewerPolicy === 'mandatory' \|\|" src/assessment.mjs` | no output (exit 1) — inline rule gone |
| `npm test` | **`1..1431` top-level, tests 1434, pass 1434, fail 0, cancelled 0, skipped 0, todo 0**, exit 0, ~19.3 s |
| `git diff --check 4e531c1 a5a49e3` | clean |
| `gate-push -C . <brief> 4e531c1 a5a49e3` | `escalate` on `test/plan-intake-wiring.test.mjs` — known false positive (in brief `Files:`) |
| Direct probe: `submitReadyPlanTasks` with a throwing planStore / null store | no throw; returns a skip row with the error text |
| Direct probe: temp archive with `plan-intake.mjs` renamed | `tick()` rejects `ERR_MODULE_NOT_FOUND` (S1) |
| Direct probe: old vs new rule over all 16 policy/impact/security cells | only `disabled/high` and `advisory/high` change (N1) |
| `AGENT2MIND_PLANS` = temp file with one ready authorized plan, run the two existing tick tests | 2/17 fail because intake submits an extra job (N2) |

## Findings

### S1 — a failing dynamic import aborts the tick before the review/recovery/dispatch stages (should-fix)

`src/assessment.mjs:1181`. The lead note requires that a plan-intake throw cannot break the tick. `submitReadyPlanTasks` is exception-safe, but the `await import('./plan-intake.mjs')` that invokes it is not wrapped in `try/catch`. **Scenario:** a deploy loses `src/plan-intake.mjs` (or the module gets a syntax/transitive-import error); every `tick()` rejects at `:1181` after completions have been consumed, so the review gate, automatic recovery, event intake, reassessment and dispatch stages for that cycle never run. The supervisor catches the rejection (`src/assessment.mjs:1463`) and keeps the process alive, but the cycle is lost and repeats until the module is restored. A two-line guard around the import + call that records the failure in `planIntake` (or a `supervision.report`) would keep the rest of the tick independent of intake, consistent with the note's intent. This is a robustness gap, not a failure of any committed test or of the normal path.

### N1 — `advisory` + high-impact is now gated and auto-accepted, a second changed cell (note)

`src/assessment.mjs:1194`; codified at `test/review-gate.test.mjs:125`. At base, `reviewerPolicy: 'advisory'` + `impact: 'high'` ran the two-reviewer pool with `gated = false`, so the job stayed `verifying` whatever the verdict — the documented "advisory never accepts or blocks" behaviour (the existing test at `test/review-gate.test.mjs:178` still covers only the routine case). With `requiresReview`, `effectiveReviewPolicy` upgrades high impact under `advisory` to `automatic`, so the new loop gates it: two clean verdicts auto-accept (`acceptedBy: 'hermes (review gate)'`) and blocking findings hold the job. This follows the brief's "one rule must decide both" and matches the plan gate, and the committed matrix test asserts the new `accepted` final state, but it contradicts the brief's Scope sentence "`advisory` still reviews without gating as today" and is a real second cell change besides `disabled/high`. Lead should confirm this is the intended single-rule consequence; if not, the review loop needs an explicit advisory carve-out for the high-impact upgrade.

### N2 — default-on intake makes existing tick tests depend on the operator's real plan store (note)

`src/assessment.mjs:624` (`planIntake: overrides.planIntake ?? true`, combined with the default `createPlanStore()` at `:623`). Any test that calls a real `tick()` without passing `planStore` now reads `AGENT2MIND_PLANS` / `~/.config/agent2mind/plans.jsonl`. **Scenario (exercised):** point `AGENT2MIND_PLANS` at a temp store containing one ready authorized plan and run `node --test test/assessment-supervisor.test.mjs test/assessment-recovery-budget.test.mjs`; intake submits an extra `probe-plan/T1` job into the test store, and **2/17 tests fail** (`maxAttempts 2 ...` gets `4 !== 3`, and `one tick drains three queued jobs at capacity three` fails). With the current real store (five plans, no ready authorized task) `npm test` is green. Default-on is what the brief asks, and both affected test files are outside this brief's `Files:` allowlist, so this is not a defect in the diff's production behaviour; it is a test-isolation follow-up (pass `planIntake: false` or a temp `planStore` in those tests).

## Checks performed

- Read `git diff 4e531c1 a5a49e3` in full (4 files, +100/−10); `--name-status` confirms only the four allowlisted files; no dependency/lockfile change.
- Read the full `tick()` (`src/assessment.mjs:1129-1339`), `src/plan-intake.mjs` (all 137 lines), `effectiveReviewPolicy`/`requiresReview`/`reviewError` (`src/plan.mjs:523-548`), `reviewTaskFor` (`src/review-gate.mjs:35-69`), `normalizeTaskPackage` (`src/assessment.mjs:79-140`), `createAssessmentStore` (`:182-270`, `store.file`) and the supervisor `tick` error path (`:1442-1470`).
- Ran the brief's "How to verify" block: `node --check` both source files, targeted tests (56/56), the inline-rule grep (empty), and `npm test` (1434/1434).
- Traced intake placement: after the completion-ingestion `for` loop, before the review-gate loop; `submitReadyPlanTasks` receives `deps.planStore`, the assessment `store`, `api.submit`, `path.join(path.dirname(store.file), 'plan-briefs')` and `deps.now`.
- Verified submitted-only-once semantics in `src/plan-intake.mjs:104-126` (`activeJob` filter, `submitReadyPlanTasks` duplicate filter) and in the committed test (`second tick triggered []`, one job).
- Probed `submitReadyPlanTasks` for exception safety (throwing `planStore.list`, `null` store): both return a skip row, no throw.
- Probed a failing dynamic import by renaming `src/plan-intake.mjs` in a temp `git archive` of head: `tick()` rejects `ERR_MODULE_NOT_FOUND` (S1).
- Computed the full old-vs-new policy × impact × security matrix and cross-checked the new committed test expectations; only `disabled/high` and `advisory/high` change (N1).
- Checked review-job exemption: `reviewTaskFor` sets `taskType: 'review'`; the loop's `continue` and `requiresReview`'s `taskType`/`origin` guards both exempt it; no recursive reviews (tests cover this at `test/review-gate.test.mjs:144-159`).
- Checked the committed tests: new wiring tests cover submit-once, second tick, `planIntake: false`, exact brief path, and skipped reporting; review-gate test keeps the old routine/automatic/mandatory rows and adds disabled/high and advisory/high plus final states.
- Ran `git diff --check`; read `package.json` scripts (no lint script beyond `node --test`).
- Probed test hermeticity with a populated temp `AGENT2MIND_PLANS` (2/17 failures) — N2.
- Confirmed gate-push's scope escalation names only `test/plan-intake-wiring.test.mjs`, which is in the brief's `Files:` allowlist — known false positive.
- Karpathy rule 10: the change is surgical (one export, one 11-line block, one rule substitution, no new dependency/abstraction); it does not touch out-of-scope files; the new tests are the goal-driven acceptance checks and the full suite passes.

## Areas not verified

- No live supervisor/Hermes tick against a real Orca dispatch or a real project checkout; the intake/review-gate integration was exercised only through injected test doubles and temp stores.
- The dynamic-import failure was simulated by renaming the module in a temp archive, not by a real broken deployment or a module-level syntax error inside `plan-intake.mjs`.
- The non-hermeticity probe covered only `assessment-supervisor.test.mjs` and `assessment-recovery-budget.test.mjs`; other tests that construct `createAssessor` without `planStore` were inspected for whether they call the real `tick()` but not exhaustively exercised with a populated plan store.
- The `advisory/high` interaction with `roles.json` reviewer-policy changes mid-plan was not exercised; the matrix was computed from `effectiveReviewPolicy` and the committed test.
- gate-push was run as a black box; the scope tool's internals were not inspected (the lead identified this escalation as a known false positive).
- No real ready plan with dependencies, multi-revision recovery, or a concurrent second supervisor was driven through the new intake in this session; `test/plan-intake.test.mjs` (unchanged) covers the broader intake semantics and passes in `npm test`.
