# Independent review: T2 review-policy fix round 2 (codex `359306b` vs base `e1d1332`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `t2-review-policy-fix` — brief `tasks/agent-codex-t2-review-policy-fix.md` (committed on `main` at `a39273d`).
- **Base:** `e1d1332` (`agent(codex): agent/codex/t2-review-policy`, round-1 head; direct parent of head)
- **Head:** `359306b` (`agent(codex): agent/codex/t2-review-policy-fix`, one commit on top of base)
- **Verdict:** **ACCEPT** — no blocking or should-fix findings. The round-1 `dsh S1` (a re-dispatch kept the old review under `mandatory`), the README/GUIDE `N1`, and the corrupt-`roles.json` test gap are fixed; the duplicate-dispatch concern raised in the lead notes is **not** a defect (traced and tested). Three notes record residual, non-blocking wording/coverage/edge-state nuances.
- Read-only review. Only the two report files were written; no implementation file was modified, no server was started on 7317/7417, and no external network was used. All probes used the local checkout and a throw-away `git archive` tree that was removed.

## Context

Round 1 (`agent/codex/t2-review-policy`, head `e1d1332`) introduced reviewer policies and was accepted by dsh and codebuddy with one should-fix (`S1`): `markDispatched` (then `src/plan.mjs:966-967`) only cleared `task.reviewer` and added the `review:<id>` task when `task.impact === 'high'`. Under the operator's `mandatory` policy a routine task reviewed in attempt 1 could fail, be re-dispatched as attempt 2, and still be accepted on the stale attempt-1 review. The round-2 brief asks for: one shared `requiresReview` rule used by both `reviewError` and `markDispatched`; clearing `task.reviewer` on every new attempt; passing the configured policy from the CLI dispatch path (via one helper) and from `assessment.mjs` (argument only); tests for the mandatory/automatic re-dispatch and for a corrupt `roles.json`; and corrected README/GUIDE wording (a clean verdict accepts; human approval stays for plans marked `humanApprovalRequired` and for main).

## Scope and diff

- `git diff --stat e1d1332 359306b` = **6 files, +64/−21**: `GUIDE.md`, `README.md`, `src/assessment.mjs` (+4/−1), `src/cli.mjs` (+9/−3), `src/plan.mjs` (+19/−8), `test/reviewer-gate.test.mjs` (+40/−4).
- `git diff --name-status` returns exactly those six files. All six are in the brief's `Files:` allowlist; no other file is touched. No `package.json`/lockfile change, no new dependency, no secret.
- Cumulative diff from the round-1 base (`/srv/orca/briefs/agent2mind/codex-t2-review-policy.base` = `09b418c`) to head is **6 files, +145/−40** — the same six files, no scope creep.
- `git diff --check e1d1332 359306b` is clean. Only one commit (`359306b`) sits on the base.

## What changed

1. **One rule.** `src/plan.mjs:532-536` adds `requiresReview(task, policy)`:
   - returns `false` for `origin === 'reviewer-gate'` or `taskType === 'review'`;
   - otherwise `effective === 'mandatory' || (effective === 'automatic' && (impact === 'high' || capabilities.includes('security')))`.
   `reviewError` (`:538-545`) and `markDispatched` (`:971`) both call this helper; `validatePlan` (`:588`) and `markTaskAccepted` (`:1009`) go through `reviewError`. The old `if (effective === 'disabled' || effective === 'advisory') return null; if (task.impact !== 'high') return null` duplication is gone.
2. **Fresh review per attempt.** `src/plan.mjs:969-970` now sets `task.reviewer = null` unconditionally on a new dispatch (the duplicate early-return at `:954-956` fires first, so a duplicate of the *same* attempt never reaches it). `:971-982` adds `review:<id>` only when `requiresReview` says so, and never twice.
3. **Callers pass the policy.** `src/cli.mjs:464` adds `readReviewerPolicy = () => roleConfig(loadRoles().roles || {}, 'reviewer').reviewerPolicy`, used by `validate` (`:592`), `mark-dispatched` (`:655-657`) and `accept-task` (`:679-682`). `src/assessment.mjs:890-896` adds `const roles = deps.readRoles()` and passes `roleConfig(roles.roles || roles, 'reviewer').reviewerPolicy` as the `markDispatched` argument; nothing else in `assessment.mjs` changed.
4. **Docs.** `README.md:785-790` and `GUIDE.md:448-452` now say: high-impact needs at least automatic review; under `mandatory` every implementation task needs an accepted independent review; a clean verdict lets the orchestrator accept (2026-11-29); human approval remains for plans marked `humanApprovalRequired` and for merging/pushing `main`.
5. **Tests.** `test/reviewer-gate.test.mjs:50-71` adds the mandatory/automatic re-dispatch test; `:109-112` asserts the dispatch-time review task for every policy/task case; `:156-166` adds the corrupt-`roles.json` fallback check with one extra `validate` spawn.

## Findings

### Blocking
None.

### Should-fix
None.

### Notes

### N1 — the blanket "gate task acceptance" wording overstates `advisory` and `disabled` (note)

`README.md:785` / `GUIDE.md:448`. The new sentence says all four policies "gate task acceptance", but only `automatic` (high/security) and `mandatory` block acceptance through `reviewError`; `advisory` surfaces a review without blocking and `disabled` does nothing for routine work. **Scenario:** an operator reads the README, selects `Advisory`, and expects a routine task result to be blocked pending review — `markTaskAccepted` returns `ok` because `requiresReview` is false. The brief's required semantics (mandatory = accepted review, clean verdict accepts, `humanApprovalRequired`/main keep human approval) are present and correct; this is a wording precision nit, not a behaviour defect.

### N2 — the assessment review loop re-encodes the rule and short-circuits `disabled` (note)

`src/assessment.mjs:1176-1179`. The scheduler independently writes `gated = reviewerPolicy === 'mandatory' || (reviewerPolicy === 'automatic' && (impact === 'high' || capabilities.includes('security')))`, and `:1176` continues before that when `reviewerPolicy === 'disabled'`. `requiresReview` upgrades a high-impact task from `disabled`/`advisory` to `automatic`, so for **high-impact + `disabled`** the plan correctly adds `review:<id>` and `markTaskAccepted` returns `review-required`, but the assessment auto-review loop will not create the review job. **Scenario:** a high-impact plan task under a `disabled` reviewer policy is dispatched (`review:T1` added), reaches `verifying`, and the scheduler never auto-dispatches a reviewer because of the `:1176` short-circuit; acceptance then waits for a manual/Orchestrator review. This is **pre-existing**, not introduced by round 2 — base `reviewError` already forced high-impact review via `effectiveReviewPolicy`, `:1176` is unchanged, and the brief explicitly limits the `assessment.mjs` change to passing the argument. Recorded so the lead knows the "matches 1175-1176" check is exact only for `automatic`/`mandatory`.

### N3 — a previously accepted plan `review:<id>` task is not reset on re-dispatch (note)

`src/plan.mjs:971-981`. On a new attempt the fix clears `task.reviewer` and reuses the existing `review:<id>` task (`if (!next.tasks.some(...))`), but it does not reset that task's `state`. **Scenario (exercised):** under `mandatory`, attempt 1 dispatches `T1` + `review:T1`; `review:T1` is dispatched and accepted; `T1` then fails from `verifying` and is retried. After the retry, `T1.reviewer` is correctly `null` and `markTaskAccepted(T1)` correctly returns `review-required`, but `review:T1` is still `accepted`, so `dispatchGate(plan, {taskId:'review:T1'})` returns `already-dispatched` and the plan cannot re-dispatch the review task. The automated review gate is not blocked because it creates a unique review job per attempt (`src/review-gate.mjs:38-41`), and a fresh verdict can still be recorded with `workplan task-review --task T1` (the field `markTaskAccepted` actually reads), so the fix's intent holds; this is an edge state for a consumer that re-dispatches the plan-level review task, not a defect in the brief's acceptance path.

## Lead-note checks

1. **Does a duplicate dispatch of the same attempt wipe a review recorded after the first dispatch?** No. `markDispatched` returns early for `dispatched`/`running`/`verifying`/`accepted` at `src/plan.mjs:954-956`, before `task.reviewer = null` at `:970`; `dispatchGate` likewise returns `duplicate` at `:872-875`. Proven with a probe: mandatory dispatch of routine `T1` → `recordReview(accept)` (task state stays `dispatched`) → `markDispatched` again (`attemptId: 'job-1'`) returns `{duplicate: true, attempt: 1}` and the `{agent:'goose', outcome:'accept'}` reviewer is preserved. `test/plan.test.mjs:191-212` also pins that the duplicate keeps `attempt` 1 and `dispatch.attemptId` `a1`.
2. **Single rule and match.** `requiresReview` is used by both `reviewError` and `markDispatched`; `validatePlan` and `markTaskAccepted` route through `reviewError`. It matches `assessment.mjs:1177-1178` for non-`disabled` policies; see N2 for the pre-existing `disabled` short-circuit.
3. **`assessment.mjs` change is only the argument.** Yes: `+ const roles = deps.readRoles();` and the `reviewerPolicy:` property on `markDispatched` (`:891-896`). No other assessment logic changed.
4. **Docs wording.** The new README/GUIDE text carries the required semantics; `grep -n "requires human approval" README.md GUIDE.md` returns nothing. Plan-level `humanApprovalRequired` enforcement still exists at `src/plan.mjs:757, 778, 807` (unchanged in round 2).
5. **Corrupt `roles.json` test.** `test/reviewer-gate.test.mjs:162-166` writes `{`, dispatches a routine+security task, and asserts `workplan validate` exits 4 with a `review-required` blocker (same result as the missing-file case at `:156-160`) rather than crashing; `loadRoles` catches `JSON.parse` failure and `normalizeRoles({})` falls back to the `reviewer.reviewerPolicy: 'automatic'` default (`src/role-config.mjs:65-70, 99`, `DEFAULT_ROLES`).

## Checks performed

| Check | Command | Result |
| --- | --- | --- |
| Round-2 diff | `git diff e1d1332 359306b` | read in full; 6 files, +64/−21, all six in the brief allowlist |
| Cumulative diff | `git diff 09b418c HEAD` | 6 files, +145/−40; same six files, no scope creep |
| Whitespace | `git diff --check e1d1332 359306b` | clean |
| Syntax | `node --check src/plan.mjs && node --check src/cli.mjs && node --check src/assessment.mjs` | pass |
| Test syntax | `node --check test/reviewer-gate.test.mjs` | pass |
| Brief tests | `node --test test/reviewer-gate.test.mjs test/plan.test.mjs` | **36 tests, 36 pass, 0 fail** (~8.0 s) |
| Full suite | `npm test` | **1..1377, tests 1377, pass 1377, fail 0, cancelled 0, skipped 0, todo 0**, exit 0 (~19.3 s) |
| Red check | `git archive e1d1332` + head `test/reviewer-gate.test.mjs`, `node --test test/reviewer-gate.test.mjs` | **20 tests, 16 pass, 4 fail** — `not ok 4` mandatory re-dispatch, `not ok 5` automatic retry keeps reviewer, `not ok 9` mandatory routine dispatch-time review task, `not ok 11` automatic security dispatch-time review task; the same file on head is **20 pass / 0 fail** |
| Duplicate wipe | node probe using `normalizePlan`/`markDispatched`/`recordReview` | duplicate returns `duplicate: true, attempt: 1`, reviewer `goose/accept` preserved; `dispatchGate` also `duplicate` |
| Mandatory→mandatory retry | node probe using `recordFailure`/`authorizeRecovery`/`markDispatched`/`markTaskAccepted`/`validatePlan` | attempt 2, `reviewer: null`, `review:T1` present exactly once, acceptance `review-required`, validation `review-required` |
| Stale review-task state (N3) | node probe accepting `review:T1` before failing `T1` | `review:T1:accepted` survives; `dispatchGate` returns `already-dispatched`; `T1` still requires a fresh review |
| High-impact + disabled (N2) | node probe | `review:T1` added and acceptance `review-required` even under `disabled`; assessment loop would skip it at `:1176` |
| Docs grep | `grep -n "requires human approval" README.md GUIDE.md` | no matches |
| Scope | `git diff --name-only e1d1332 359306b` | only the six allowlisted files; no `package.json`/lockfile change |
| Karpathy rule 10 (`AGENTS.md:50-55`) | diff review | surgical: one helper instead of a duplicated rule, no new dependency/abstraction, only the brief's files, and the fix is proven by tests that fail on base and pass on head |

## Areas not verified

- No live orchestrator/Hermes tick was run, so the `assessment.mjs:891-896` `readRoles()` → `markDispatched` integration was reviewed statically and exercised only through the plan-level functions, not an end-to-end dispatch job.
- No multi-process/concurrent duplicate-dispatch race against one plans store; duplicate protection is state-based and was tested single-process only.
- The corrupt-`roles.json` spawn covers `workplan validate` only; `workplan mark-dispatched` and `accept-task` were not separately spawned against a corrupt file (they share the same `readReviewerPolicy` helper, reviewed statically).
- A mid-plan policy switch (e.g. `mandatory` → `automatic`/`disabled`) was not exercised beyond the N3 note probe; the brief's scope is per-attempt fresh review, not policy migration.
- The automated review-gate job path (`src/review-gate.mjs`) was read to confirm it creates a unique review job per attempt, but no real review job/verdict was produced in this session.
