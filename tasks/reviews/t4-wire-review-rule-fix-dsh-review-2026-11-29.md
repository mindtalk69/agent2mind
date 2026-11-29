# Independent review — codex t4-wire-review-rule-fix (round 2)

- **task:** `t4-wire-review-rule-fix`
- **reviewer:** `dsh/deepseek-flash`
- **base:** `a5a49e3` · **head:** `e123d22`
- **cumulative base:** `4e531c1` (read from `/srv/orca/briefs/agent2mind/codex-t4-wire-review-rule.base`)
- **brief:** `tasks/agent-codex-t4-wire-review-rule-fix.md` (committed on `main` at `626ba8e`; the branch is based on `a5a49e3`, so the brief was read with `git show 626ba8e:...`)
- **verdict:** **accept** — 0 blocking, 0 should-fix, 2 notes (this review's `N1`, `N2`; the round-1 `dsh N2` is verified below, not re-raised)
- **read-only:** only the two report files were written. No implementation file was modified, no server was started on 7317/7417, and no external network was used. All probes used temp directories that were removed.

## Scope and diff inspected

`git diff --name-status a5a49e3 e123d22` lists exactly three modifications, all on the brief's
`Files:` allowlist:

- `src/assessment.mjs`
- `test/plan-intake-wiring.test.mjs`
- `test/review-gate.test.mjs`

`git diff --stat a5a49e3 e123d22` = **3 files, +59/−17**; `git diff --check` is clean. The
cumulative diff `git diff 4e531c1 e123d22` = **4 files, +146/−14** and adds only
`src/plan.mjs` from round 1 (the `requiresReview` export), which was already in the round-1
allowlist. No `package.json`/lockfile change, no new dependency, no secret.
`src/plan.mjs` and `src/plan-intake.mjs` are unchanged in this round, as the brief requires.

## What the fix changes

1. **`src/assessment.mjs:625`** — `planIntake: overrides.planIntake ?? !overrides.store`, with the
   comment "Keep custom assessment stores isolated from the operator's plans unless they opt in."
   Default-on for the real assessor (no `store` override); off when a caller injects its own
   assessment store unless it passes `planIntake: true`.
2. **`src/assessment.mjs:1180-1196`** — the lazy `await import('./plan-intake.mjs')` and the
   `submitReadyPlanTasks(...)` call are wrapped in `try/catch`. The catch stores
   `planIntake.error` (message only) and execution continues to the review loop. The helper already
   swallows scan-level errors (it returns `skipped: [{planId: null, taskId: null, reason}]`,
   `src/plan-intake.mjs:133-135`), so the new code also maps the first such entry to
   `planIntake.error` (`src/assessment.mjs:1190-1192`).
3. **`src/assessment.mjs:1202`** — comment "The plan gate's rule keeps high-impact work at
   automatic review or higher." above `requiresReview`. Behavior is unchanged; this is the
   requested lock for the round-1 `advisory` + high-impact cell.
4. **Tests:**
   - `test/review-gate.test.mjs:144-159` — the former "all high-impact reviewers…" test now sets
     `policy: 'advisory'` and asserts two reviewers, `accepted`, `acceptedBy: 'hermes (review gate)'`
     and `reviewRef`. The policy matrix row `['advisory', 'high', …, 2, 'accepted']`
     (`test/review-gate.test.mjs:125`) remains.
   - `test/review-gate.test.mjs:178-187` — routine + `advisory` reject is recorded in
     `steps.reviewGate.verdicts` and the job stays `verifying` (reviewed, not gated).
   - `test/review-gate.test.mjs:189-198` — failing intake (injected `planStore.list()` throws) sets
     `planIntake.error` and the same tick still creates the review job.
   - `test/plan-intake-wiring.test.mjs:65-81` — an assessor with an injected store and no
     `planIntake` flag does not read the default plan store (no trigger, empty assessment store, no
     `readFileSync` of the default plan file). `setup()` now defaults `planIntake = true`
     (`:11`) so the wiring tests opt in explicitly.

## Lead-note verification

#### B1 (round 1: high-impact under `advisory` is gated) — intended, now locked; not re-raised

The orchestrator decision says this is intended (one rule; high-impact never drops below automatic
review, matching the plan gate). The head locks it with both:

- a test: `test/review-gate.test.mjs:144-159` plus matrix row `advisory/high → 2 reviewers →
  accepted` at `:125`; under the old ungated behavior the job would stay `verifying` and the
  `accepted` assertion would fail, so the test genuinely locks the gate;
- a comment: `src/assessment.mjs:1202`.

No production behavior changed in this round. Per the lead note this is **not** a finding.

#### S1 (intake import/call must not abort the tick) — fixed and verified by probe

Read `src/assessment.mjs:1180-1196`: both the `await import` and the call are inside one
`try/catch`; the catch sets `planIntake.error` and falls through to the review loop.

Direct probe (temp `git archive e123d22`, `src/plan-intake.mjs` moved away, `planIntake: true`,
injected temp store):

```
planIntake: {"skipped":[],"error":"Cannot find module '.../src/plan-intake.mjs' imported from .../src/assessment.mjs"}
readRoles calls after intake: 1 | readEvents calls: 1
IMPORT_GUARD_OK: tick continued and reported planIntake.error
```

i.e. the tick no longer rejects with `ERR_MODULE_NOT_FOUND`; it records the message and reaches the
next stages.

#### dsh N2 (`planIntake` must default off with an injected store; real assessor still on intake) — fixed

- **Default:** `src/assessment.mjs:625` is `overrides.planIntake ?? !overrides.store`.
- **Existing tick tests no longer read the real plan store:** created a temp `AGENT2MIND_PLANS`
  file with one ready authorized plan, confirmed it is dispatchable (it is submitted by the
  production-default assessor in the next probe), then ran
  `AGENT2MIND_PLANS=<temp plans.jsonl> node --test test/assessment-supervisor.test.mjs
  test/assessment-recovery-budget.test.mjs` → **17 tests, 17 pass, 0 fail**. Both files inject
  `store`, so the new default keeps them off the real plan store.
- **The real server assessor still runs intake:** `createAssessor({})` (no `store` override) with
  `AGENT2MIND_STATE`/`AGENT2MIND_PLANS` in a temp dir reported
  `planIntake default: true`, `store: <temp>/assessments.jsonl`, `planStore: <temp>/plans.jsonl`,
  and its tick returned `triggered: [{id: "asm-r1-…", reason: "plan intake"}]`,
  `planIntake: {skipped: []}`. The production call sites pass no `store`
  (`src/server.mjs:413-416` via `startAssessmentSupervisor`, `src/assessment.mjs:1399`,
  `src/hermes-cli.mjs:37`).

## Verification

| Command / probe | Result |
|---|---|
| `node --check src/assessment.mjs` | exit 0 |
| `node --check test/plan-intake-wiring.test.mjs && node --check test/review-gate.test.mjs` | exit 0 |
| `node --test test/plan-intake-wiring.test.mjs test/review-gate.test.mjs` | 58 tests, 58 pass, 0 fail |
| `npm test` | 1436 tests, 1436 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo; exit 0 (~22.8 s) |
| `AGENT2MIND_PLANS=<temp ready authorized plan> node --test test/assessment-supervisor.test.mjs test/assessment-recovery-budget.test.mjs` | 17 tests, 17 pass, 0 fail |
| production-default assessor (`createAssessor({})`, temp state + ready plan) | `planIntake === true`; tick triggered `plan intake`; `planIntake: {skipped: []}` |
| failing-import probe (temp archive, module renamed) | tick continued, `planIntake.error` = `Cannot find module …` |
| `git diff --name-status` / `--stat` / `--check` | 3 allowlisted files, +59/−17, clean |
| cumulative `git diff 4e531c1 e123d22` | 4 files, +146/−14; all in round-1+round-2 `Files:` |

## Findings

### N1 — the S1 import-failure branch has no committed regression test (note)

`test/review-gate.test.mjs:189` (with `src/assessment.mjs:1181-1195`). The committed failing-intake
test injects `planStore: { list() { throw new Error('plan store unavailable'); } }`, which
`submitReadyPlanTasks` already catches internally (`src/plan-intake.mjs:133-135`) and reports as a
scan-level `skipped` row. The test therefore exercises the new scan-failure mapping
(`src/assessment.mjs:1190-1192`), not the `await import` catch that round-1 S1 named. **Concrete
scenario:** remove the outer `try/catch` around the dynamic import and this committed test still
passes (the helper never throws); the regression is only caught by the missing-module probe above,
not by the suite. Non-blocking: the brief explicitly allows either failing-intake variant
("inject a planStore whose `list` throws, or a module that fails"), and the guard is present and was
verified here by direct probe.

### N2 — `planIntake.error` is recorded but not surfaced to operators (note)

`src/assessment.mjs:1194` (consumer at `src/assessment.mjs:1471`). The new error lives only in the
tick result. The supervisor's report hook fires only when `last.triggered.length || last.ran.length`
and the server logs only those counts (`src/server.mjs:414-416`), so a persistent intake failure is
not emitted as a `supervision.report`/inbox event. **Concrete scenario:** a deploy loses
`src/plan-intake.mjs` (or the plan store becomes unreadable); every tick sets
`planIntake.error: "Cannot find module …"`, yet the server prints `0 triggered, 0 run` and no
alert reaches the coordination inbox. Non-blocking for this brief: the brief asked only to record
`planIntake.error` and continue the tick, which is done; this is an observability follow-up.

## Checks performed

- Read the full `git diff a5a49e3 e123d22` and the cumulative `git diff 4e531c1 e123d22`;
  `--name-status` confirms only allowlisted files, no dependency/lockfile change.
- Read the changed `tick()` region (`src/assessment.mjs:1179-1204`), the assessor defaults
  (`:619-650`), the review-gate loop (`:1200-1287`), `requiresReview`/`effectiveReviewPolicy`
  (`src/plan.mjs:523-537`), `submitReadyPlanTasks` (`src/plan-intake.mjs:98-137`) and the
  supervisor report hook (`src/assessment.mjs:1462-1472`).
- Ran the brief's "How to verify": `node --check src/assessment.mjs`, the two named test files
  (58/58), and `npm test` (1436/1436, exit 0).
- Verified the B1 lock (test + comment); confirmed no production behavior change in this round.
- Probed S1 by renaming `src/plan-intake.mjs` in a temp archive: tick continued past intake and
  reported `planIntake.error`.
- Verified dsh N2 with a temp ready authorized plan in `AGENT2MIND_PLANS`: the two named tick tests
  pass (17/17), and the real production-default assessor still runs intake.
- Read the new isolation test (`test/plan-intake-wiring.test.mjs:65-81`) and the failing-intake
  test (`test/review-gate.test.mjs:189-198`); both would fail if the corresponding fix were
  reverted (default `?? true`, or no `planIntake.error` mapping), except for the import branch
  noted in N1.
- Checked Karpathy rule 10: the change is surgical (two small production hunks + tests, no new
  abstraction/dependency), stays inside the `Files:` allowlist, and the added tests are the
  goal-driven verify step; the full suite is green.

## Areas not verified

- No live supervisor/Hermes tick against a real Orca dispatch or a real project checkout; intake
  and the review gate were exercised with injected doubles and temp stores only.
- The S1 import failure was simulated by renaming the module in a temp `git archive`, not by a real
  broken deployment or a syntax error inside `plan-intake.mjs`.
- The populated-real-store probe used a single ready authorized task with no dependencies; other
  plan states and multi-revision plans were not replayed against the supervisor tests.
- Only `test/assessment-supervisor.test.mjs` and `test/assessment-recovery-budget.test.mjs` were
  exercised with a populated plan store (per the lead note); other assessor-constructing tests were
  not swept for real-store reads.
- `gate-push`/the diff gate was not run (no tool/network in this review); scope was confirmed by
  direct `git diff --name-status` against the allowlists.
- Whether the dashboard renders `supervisor.status().last.planIntake.error` was not checked; this
  is the observability gap in N2.
