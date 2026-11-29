# Independent review — t4-wire-review-rule (codebuddy/hy3)

- Brief: `tasks/agent-codex-t4-wire-review-rule.md`
- Diff reviewed: `git diff 4e531c1 a5a49e3` (branch `agent/codex/t4-wire-review-rule`), 4 files, +100/-10
- Direction checked: AGENTS.md "Current direction" rule 10 and `.agents/skills/karpathy-guidelines/SKILL.md`
- **Verdict: reject** — 1 blocking finding, 1 should-fix finding

## Summary

The plan-intake wiring half is sound: intake runs once per tick after completion ingestion, submitted ids
are reported with reason `plan intake`, skipped tasks are carried on `planIntake.skipped`, the lazy import
avoids the ESM cycle, and `planIntake: false` switches it off. Tests and linters are green.

The review-loop half has one specification violation: unifying the rule through `requiresReview` (which
delegates to `effectiveReviewPolicy`, `src/plan.mjs:527-531`) upgrades `advisory` to `automatic` for
high-impact work. The brief explicitly requires "advisory still reviews without gating as today", but the
new code gates advisory/high-impact jobs. This is the only extra changed cell beyond the intended
disabled/high-impact change, and the branch's own new test table encodes the changed behaviour rather
than preserving the old one. Separately, the lazy import is unguarded, so an import rejection aborts the
whole tick.

## Findings

### B1 — high-impact work under `advisory` is now gated (blocking)

- Location: `src/assessment.mjs:1194` (`const gated = requiresReview(job.task, reviewerPolicy);`); root
  cause in `src/plan.mjs:529` (`effectiveReviewPolicy` upgrades `advisory` → `automatic` for high impact).
- Requirement violated: brief Scope item 2, "advisory still reviews without gating as today", and the lead
  note "advisory still reviews ungated". Before the diff, `reviewerPolicy === 'advisory'` always produced
  `gated === false`: reviewers were dispatched, verdicts were recorded as notes, and the implementation
  job was never auto-accepted or blocked. After the diff, `requiresReview(task, 'advisory')` returns `true`
  for high-impact tasks, so the `gated` branches at `src/assessment.mjs:1204`, `:1262-1265` and `:1267-1270`
  now block on a missing fleet, auto-accept on clean verdicts, and send the job to `awaiting-orchestrator`
  when a review produces findings.
- Concrete scenario (reproduced at runtime with injected fleet/dispatch): a `verifying`, high-impact
  implementation job with `reviewerPolicy: 'advisory'`; two reviewers are dispatched; both return a clean
  JSON verdict plus a `## Blocking / ### B1 — Wrong result` report. Under the old rule the job stays
  `verifying` (exactly what `test/review-gate.test.mjs:178` 'advisory never accepts or blocks' asserts for
  routine impact). With this diff it moves to `awaiting-orchestrator` with summary
  `Hermes held T27: B1 blocking: Wrong result; review ... rejected`. Conversely, clean verdicts now
  auto-accept an advisory/high job.
- The new table at `test/review-gate.test.mjs:125` explicitly expects `['advisory','high',['core'],2,'accepted']`,
  i.e. it locks in the gated behaviour. Existing advisory tests only cover routine impact
  (`test/review-gate.test.mjs:178`, `:489`), so they mask the regression.
- Severity: blocking. It changes supervisor decisions (auto-accept / orchestrator hold) for a whole class
  of tasks against an explicit scope requirement. A compliant implementation must keep advisory reviews
  ungated (e.g. force `gated = false` for advisory) while still dispatching reviewers.

### S1 — a failing lazy import rejects the whole tick (should-fix)

- Location: `src/assessment.mjs:1181` (`const { submitReadyPlanTasks } = await import('./plan-intake.mjs');`).
- `submitReadyPlanTasks` itself never throws: its body is wrapped at `src/plan-intake.mjs:103-135` and
  converts store, brief-write and submit failures into `skipped` entries. The lead-note claim "a
  plan-intake throw cannot break the tick" therefore holds for that function, but not for the dynamic
  import, which has no guard.
- Concrete scenario (reproduced with an ESM loader that throws while resolving `plan-intake.mjs`):
  `await assessor.tick()` rejects with the import error. Because the import sits at `src/assessment.mjs:1181`
  — after completion ingestion but before the review loop, scheduled recoveries, coordination intake,
  reassessment and queued-job runs — all of those stages are skipped for that tick. Repeated ticks kept
  rejecting. The supervisor catches the rejection at `src/assessment.mjs:1463` and records
  `last = { ok: false, error }`, so the process stays up, but the tick's work is lost and no report is
  emitted (`:1462` then reads `last.triggered.length` inside the same try/catch).
- Severity: should-fix. The module normally exists and validates, so this is a robustness gap rather than
  a normal-path defect; wrap the import plus intake call in a try/catch and record a skipped entry.

## Review-loop behaviour, every policy × impact × security cell

"Skipped" = `continue` before any review; "ungated" = reviewers dispatched but no auto-accept/block;
"gated" = reviewers dispatched and the gate may auto-accept or block. Review jobs (`taskType === 'review'`)
are exempt in both versions.

| reviewerPolicy | impact | security | before | after | changed |
| --- | --- | --- | --- | --- | --- |
| disabled | routine | no | skipped | skipped | — |
| disabled | routine | yes | skipped | skipped | — |
| disabled | high | no | skipped | gated | yes (intended by brief) |
| disabled | high | yes | skipped | gated | yes (intended by brief) |
| advisory | routine | no | ungated | ungated | — |
| advisory | routine | yes | ungated | ungated | — |
| advisory | high | no | ungated | gated | **yes — B1** |
| advisory | high | yes | ungated | gated | **yes — B1** |
| automatic | routine | no | skipped | skipped | — |
| automatic | routine | yes | gated | gated | — |
| automatic | high | no | gated | gated | — |
| automatic | high | yes | gated | gated | — |
| mandatory | routine | no | gated | gated | — |
| mandatory | routine | yes | gated | gated | — |
| mandatory | high | no | gated | gated | — |
| mandatory | high | yes | gated | gated | — |

The table was produced by evaluating the old inline expression against `requiresReview` for all 16 cells;
the advisory/high rows were additionally reproduced end-to-end as described in B1.

## Plan-intake wiring checks (lead note 1 and 3)

- Intake is invoked once per tick at `src/assessment.mjs:1178-1188`, after the completion loop (`:1136-1177`).
- `submitted` ids are pushed to `triggered` with reason `plan intake` (`:1186`); `skipped` is returned as
  `planIntake.skipped` (`:1187`, `:1338`). Brief contents are not logged.
- Lazy `await import` (`:1181`) is used, avoiding the top-level cycle with `src/plan-intake.mjs:4`; this is
  the option chosen by the diff, as the brief requires.
- `planIntake: overrides.planIntake ?? true` (`:624`) switches it off; covered by
  `test/plan-intake-wiring.test.mjs:56`.
- `submitReadyPlanTasks` never throws (`src/plan-intake.mjs:103-135`); the import case is S1.

## Karpathy-guidelines check (AGENTS.md rule 10)

- Simplicity/surgical: the diff is confined to the four listed files and the inline rule is removed rather
  than duplicated; no new dependencies or unrelated refactors. Good.
- Goal-driven: tests were added for the wiring and for the gating matrix. However, the new matrix test
  codifies a behaviour the brief forbids (B1) instead of asserting the stated success criterion, so the
  verify step does not actually protect the requirement.
- Think before coding: the conflict between "one rule decides both" and "advisory still reviews without
  gating" should have been surfaced rather than silently resolved in favour of gating. This is the direct
  cause of B1.

## Checks performed

- `git diff 4e531c1 a5a49e3` and surrounding code read (`src/assessment.mjs`, `src/plan.mjs`,
  `src/plan-intake.mjs`, `src/review-gate.mjs`, `test/review-gate.test.mjs`,
  `test/plan-intake-wiring.test.mjs`, supervisor loop).
- `node --check src/assessment.mjs && node --check src/plan.mjs` — pass.
- `grep -n "reviewerPolicy === 'mandatory' ||" src/assessment.mjs` — no match (inline rule gone).
- `node --test test/plan-intake-wiring.test.mjs test/review-gate.test.mjs` — 56 pass, 0 fail.
- `npm test` — 1434 pass, 0 fail.
- Runtime evaluation of all 16 policy × impact × security cells, comparing the old inline expression to
  `requiresReview`.
- Runtime reproduction of advisory/high gating with injected fleet, dispatch and blocking verdicts.
- Runtime reproduction of a rejected `tick()` under a failing dynamic import (two consecutive ticks).
- `git status --short` clean apart from these two report files; no implementation file touched.

## Areas not verified / limitations

- No live server or real agent dispatch was run (constraint: no servers on 7317/7417, no network); all
  dispatch and status reads use the injected fakes from the test harness.
- Gate-push scope escalation on the new test file was not treated as a finding (lead note 4: known false
  positive).
- `task.origin === 'reviewer-gate'` on a job whose `taskType` is not `review` was not observed in practice;
  source shows the two coincide at `src/plan.mjs:982`, so the origin exemption does not change the loop.
- The supervisor was exercised only through its injected-tick path; long-running behaviour after many
  repeated import failures was not measured.
