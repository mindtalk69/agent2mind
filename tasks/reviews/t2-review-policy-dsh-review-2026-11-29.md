# Independent review: t2-review-policy (codex `e1d1332` vs base `09b418c`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `t2-review-policy` (brief `tasks/agent-codex-t2-review-policy.md`, committed on main at `4cdd40c`)
- **Base:** `09b418c` (`tasks: T8 to copilot ...` — includes the T2 brief)
- **Head:** `e1d1332` (`agent(codex): agent/codex/t2-review-policy`, one commit)
- **Verdict:** **ACCEPT** — `reviewError` now enforces the brief's rule table (automatic = high impact or `security`; mandatory = every implementation task; reviewer-gate/review tasks exempt), the `human-approval-required` return is gone from the reviewer gate (only the authorize path keeps it), both `workplan validate` and `workplan accept-task` pass the configured `roles.json` reviewer policy, and an unreadable/unparseable/invalid roles file falls back to `automatic`, never `disabled`. Targeted tests 34/34 and `npm test` 1375/1375 pass; the new tests fail 4/18 against the base source. One non-blocking should-fix (a re-dispatched routine task can still be accepted on a pre-failure review) and one note (README/GUIDE still say `mandatory` needs human approval) are recorded below.
- Read-only review. Only the two report files were written. No implementation file touched, no server on 7317/7417, no external network. All probes used isolated temp `HOME`/`AGENT2MIND_*` state and were cleaned up.

## Context

The brief (`tasks/agent-codex-t2-review-policy.md`, PRD T2 / T18 L-B1) says the Hermes loop
(`src/assessment.mjs:1172-1177`) already gates `mandatory` = every implementation task and
`automatic` = high impact or `security`, while the plan gate disagreed: `reviewError`
(`src/plan.mjs:532`) returned `null` for every non-high task (so routine work was accepted with no
review), `mandatory` added a human-approval requirement, and the CLI never passed the configured
policy (it used the `'automatic'` default). Operator decision 2026-11-29 (R4): **mandatory = every
implementation task needs an accepted independent review; a clean verdict accepts, with no human
approval from the reviewer policy.** Human approval remains only on the plan-level
`humanApprovalRequired`/new-scope path at authorization.

This is not a dormant change: the live `data/roles.json:54` sets `"reviewerPolicy": "mandatory"`, so
the next `workplan validate`/`accept-task` in this checkout enforces review for routine tasks too.

## Scope and diff

- `git diff --stat 09b418c e1d1332` = **3 files, +88/−26**: `src/cli.mjs` +9/−2, `src/plan.mjs`
  +4/−4, `test/reviewer-gate.test.mjs` +75/−20.
- `git diff --name-status` = `M src/cli.mjs`, `M src/plan.mjs`, `M test/reviewer-gate.test.mjs`.
  All three are in the brief's `Files:` allowlist (`src/plan.mjs`, `src/cli.mjs`, `test/plan.test.mjs`,
  `test/reviewer-gate.test.mjs`). `test/plan.test.mjs` is intentionally unchanged: the brief asked to
  check its line 185 and keep it (it is the plan-level `humanApprovalRequired` at authorize), and it
  stays.
- `git diff --check 09b418c e1d1332` is clean; `package.json`/lockfile are untouched; no new
  dependency and no secret in the diff.

## What changed

### `src/plan.mjs:526-543`

`effectiveReviewPolicy` is unchanged (high impact still upgrades `disabled`/`advisory` to
`automatic`); only its stale "mandatory additionally requires human approval" comment is corrected.
`reviewError` now is:

```js
function reviewError(task, policy = 'automatic') {
  if (task.origin === 'reviewer-gate' || task.taskType === 'review') return null;
  const effective = effectiveReviewPolicy(task, policy);
  if (effective === 'disabled' || effective === 'advisory') return null;
  if (effective === 'automatic' && task.impact !== 'high' && !task.capabilities.includes('security')) return null;
  if (!task.reviewer || !text(task.reviewer.agent)) return 'review-required';
  if (task.reviewer.agent === task.dispatch?.agent) return 'reviewer-not-independent';
  if (task.reviewer.outcome !== 'accept') return 'review-rejected';
  if ((task.reviewer.findings || []).some((f) => f.severity === 'blocking' && f.resolved !== true)) return 'review-findings-unresolved';
  return null;
}
```

This matches the brief's rule table: `disabled`/`advisory` → null, `automatic` → high impact or
`security` capability, `mandatory` → every task; reviewer tasks are exempt; the existing independence
/ accept / resolved-findings checks are unchanged. The `human-approval-required` return was removed.
`task.capabilities` is always an array here: `reviewError` is only called from `validatePlan` and
`markTaskAccepted`, both of which call `normalizePlan` first, and `normalizeTask`
(`src/plan.mjs:165-167`) always builds `capabilities` with `list(...)`.

### `src/cli.mjs:13, 586-592, 673-679`

`workplan validate` and `workplan accept-task` now pass
`reviewerPolicy: roleConfig(loadRoles().roles || {}, 'reviewer').reviewerPolicy` — the same read the
Hermes loop uses at `src/assessment.mjs:1172`. The import is the only other change.

### Tests (`test/reviewer-gate.test.mjs`)

The `dispatched()` helper now takes a task override object, and a 10-row table test exercises both
`validatePlan` and `markTaskAccepted` for: routine × mandatory (required), routine × automatic (not),
security × automatic (required), security × advisory/disabled (not), reviewer-gate × mandatory (not),
`taskType: 'review'` × mandatory (not), high impact × mandatory (required), high impact ×
advisory/disabled (required). A new CLI test writes a `roles.json`, runs `workplan validate` and
`workplan accept-task` through `src/cli.mjs` in an isolated temp store, checks that `mandatory` blocks
with `review-required`, that an independent accept passes with no human approval, and that removing
the roles file falls back to `automatic` (routine + security cases). The old
`human-approval-required` assertion in this file was replaced; the old "routine work skips review"
assertion is now covered by the routine × automatic row.

## Verification

### Brief "How to verify"

| Command | Result |
|---|---|
| `node --check src/plan.mjs && node --check src/cli.mjs` | **pass** (exit 0) |
| `node --test test/plan.test.mjs test/reviewer-gate.test.mjs` | **pass** — `1..34`, `# tests 34`, `# pass 34`, `# fail 0`, `# skipped 0`, `# todo 0`, ~8.0 s |
| `grep -n "human-approval-required" src/plan.mjs` | only `776: authorizePlan` (the plan-level human-approval path), as required |
| `npm test` | **pass** — `1..1375`, `# tests 1375`, `# pass 1375`, `# fail 0`, `# cancelled 0`, `# skipped 0`, `# todo 0`, exit 0, ~19.9 s |

`node --check test/reviewer-gate.test.mjs` also passes. No test/suite was skipped inside the two
targeted files; `npm test` runs `node --test` from the repo root.

### Rule table holds in both entry points

The table test above passes for `validatePlan` and `markTaskAccepted`, including the
`reviewer-gate`/`review` exemptions and the high-impact escalation under `disabled`/`advisory`. The
existing high-impact acceptance test (`test/reviewer-gate.test.mjs:31-40`) still enforces:
reviewer present → independent of `task.dispatch.agent` → outcome `accept` → no unresolved blocking
finding.

### CLI policy wiring and the failure fallback

- The new CLI test proves the configured policy is read for `validate` and `accept-task` (mandatory
  blocks; reviewed passes; missing roles file → automatic).
- The brief also requires that a roles file that *cannot be read* falls back to `automatic`, never
  `disabled`. `loadRoles` (`src/role-config.mjs:65-71`) wraps the JSON parse at line 69 in
  `try { ... } catch { return normalizeRoles({}); }`, and `roleConfig` (`:86-101`) falls back at
  line 99 to
  `DEFAULT_ROLES.reviewer.reviewerPolicy === 'automatic'`. I probed the cases the committed test does
  not: missing file, file containing invalid JSON (`{ this is not json`), JSON `null`, and a valid
  file with an invalid value (`"MANDATORY"`) all resolve to `automatic`; none throws. End-to-end,
  a corrupt `roles.json` left `workplan validate` at exit 0 and `workplan accept-task` at exit 0
  (routine task accepted), while a valid `{"roles":{"reviewer":{"reviewerPolicy":"mandatory"}}}`
  produced validate exit 4 with `review-required` and accept exit 4 with
  `workplan: review-required`. So a parse error cannot crash `workplan` and cannot silently disable
  review.
- The invalid-policy normalization is also covered by the existing `test/role-config.test.mjs:35-38`.

### Callers of the plan gate

- `grep` over `src/` shows only `src/cli.mjs:589` (`validatePlan`) and `:676` (`markTaskAccepted`)
  call the `src/plan.mjs` functions. `src/server.mjs:36,940,956,977,1003` imports
  `validatePlan` from `src/routing.mjs` (a different, routing-level function), not `src/plan.mjs`.
- `src/assessment.mjs` imports `createPlanStore, dispatchGate, markDispatched, markVerifying,
  recordFailure, authorizeRecovery, recordTaskAssessment, recordRevalidation` from `plan.mjs`; it
  does not call `markTaskAccepted` or the plan-level `validatePlan`. Its own reviewer gate at
  `:1172-1177` reads the same `roleConfig(...).reviewerPolicy` and already implements the
  mandatory/automatic split.
- No other acceptance path sets a plan task to `accepted` (`grep` for `state = 'accepted'` only finds
  `markTaskAccepted` at `plan.mjs:1008`); `workplan accept` only checks that tasks are already
  accepted, so it cannot bypass the new check.

### `test/plan.test.mjs:185` still holds

`test/plan.test.mjs` is unchanged and green. Its "already authorized work does not demand repeated
human approval" test still asserts `authorizePlan(newScope)` (new scope) returns
`human-approval-required`, and `authorizePlan(newScope, { humanApproval: true })` succeeds. That is
the plan-level authorize path (`src/plan.mjs:751-790`), outside the reviewer policy; the diff leaves
it intact.

### Regression value: the new tests fail on the base source

I ran the head `test/reviewer-gate.test.mjs` against a `git archive 09b418c` tree (base `src/`), with
the head test file copied over:

```text
ok 1-6, not ok 7 (mandatory routine), ok 8, not ok 9 (automatic security), ok 10-13,
not ok 14 (mandatory high impact), ok 15-16, not ok 17 (CLI policy), ok 18
# tests 18  # pass 14  # fail 4
```

The four failures are exactly the behaviours the brief changes: routine work under `mandatory`,
`security` capability under `automatic`, `mandatory` no longer requiring human approval, and the CLI
passing the configured policy. All 18 pass on head, so the tests are a real regression guard rather
than a restatement of current code.

### AGENTS.md rule 10 (karpathy-guidelines)

- **Think before coding:** the implementation chooses the brief's stated rule and states the
  high-impact escalation in the corrected comment; no silent extra interpretation.
- **Simplicity first:** three small edits to `plan.mjs`/`cli.mjs` plus tests; no new abstraction,
  dependency, or configurable surface.
- **Surgical changes:** only the four brief allowlisted files were considered; the actual diff is
  the three needed files and no unrelated refactor. Removing the now-unused `task.humanApproval`
  normalization is *not* done; it is harmless persisted state and the brief did not ask for it (no
  code reads a task-level `humanApproval` after this diff).
- **Goal-driven execution:** the committed tests encode the acceptance table and fail on base, which
  is the requested verify step.

## Findings

### S1 — should-fix: a re-dispatched routine task can be accepted on a pre-failure review

`src/plan.mjs:966-967` (in `markDispatched`) says "A new attempt needs a fresh review", but the reset
is guarded by `if (task.impact === 'high')`. With the new rule, `mandatory` also covers routine
tasks, yet a routine task's `task.reviewer` is not cleared on a new attempt. I reproduced this with
the real exports:

1. routine `T1`, `markDispatched(... attemptId: 'a1')`;
2. `recordReview(T1, { agent: 'goose', outcome: 'accept' })`;
3. `recordFailure(T1, { stopped: true })` → task stays `awaiting-orchestrator` with the accepted
   reviewer still attached;
4. `authorizeRecovery(T1, { decision: 'retry' })` → task `ready`, reviewer still `goose`;
5. `markDispatched(... attemptId: 'a2')` → attempt 2, reviewer still `goose`;
6. `markTaskAccepted(T1, { reviewerPolicy: 'mandatory' })` → **ok: true**, with no review of the
   attempt-2 result.

Impact: for a routine task that failed *after* a clean review was recorded (for example a later
verification/test failure), the reworked result can be accepted on the previous attempt's clean
verdict. That contradicts AGENTS.md rule 4 ("Every task result is reviewed") and the operator's
mandatory intent, and it is newly reachable for routine tasks because this diff makes them
review-gated. It is not blocking for this brief — the brief's deliverables (rule, CLI wiring, tests)
are met and this is a pre-existing `markDispatched` special case — but it needs a follow-up: clear
`task.reviewer` for any task that requires review on a new attempt (or pass the effective policy into
`markDispatched`), with a test for the failure → recovery → re-dispatch → accept path.

### N1 — note: README/GUIDE still describe `mandatory` as requiring human approval

`README.md:786` ("`mandatory` requires human approval") and `GUIDE.md:449-450` ("`mandatory`
additionally requires human approval (`human-approval-required`)") now contradict the shipped
behaviour and the operator's R4 decision; the live `data/roles.json:54` is `mandatory`, so this is
operator-facing. The brief's `Files:` allowlist and its "do NOT touch any other file" line exclude
the docs, so this branch correctly did not change them. Record it as a docs follow-up; the AGENTS.md
review gate expects README/GUIDE to be updated when behaviour changes.

## Unverified

- The implementer's own completion report/transcript is not committed on the branch (the commit body
  repeats only the brief heading), so the brief's "say in the report which you changed and why"
  narrative could not be inspected. I independently determined that `test/plan.test.mjs:185` stayed
  and the old `human-approval-required` assertion in `test/reviewer-gate.test.mjs` was replaced.
- No live assessment-supervisor run with the real `data/roles.json`/`mandatory` policy was performed
  (read-only review, no server on 7317/7417, no external network). The CLI and module probes used
  isolated temp plan stores and a temp roles file; the full Hermes review-job creation path
  (`src/assessment.mjs:1172-1245`) was read, not executed.
- The S1 reproduction is a direct unit-level sequence through `plan.mjs`, not a full failure/recovery
  run through the assessment supervisor; the state transitions it relies on (`recordFailure`,
  `authorizeRecovery` retry, `markDispatched` attempt increment) are the real exports.
- The dashboard/server plan views and `src/server.mjs` were not exercised; `server.mjs` only lists
  plans and uses `routing.validatePlan`, so it cannot bypass the plan gate, but the UI was not run.
- The CLI test uses a plan with no fleet/workers, so lane-assignment findings were not re-exercised
  with the new policy; the reviewer-policy check is independent of the fleet check.
- Docs staleness (N1) is reported, not fixed, because it is outside the brief's allowlist.
