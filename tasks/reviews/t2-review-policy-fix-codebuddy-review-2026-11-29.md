# Review: T2 review-policy fixes, round 2 (codex, branch `agent/codex/t2-review-policy-fix`)

- **Verdict: ACCEPT** (no blocking findings; one note)
- Reviewed: base `e1d1332` → head `359306b` (6 files, +64/−21), plus the cumulative round-1 diff `09b418c` → `359306b` (+145/−40).
- Reviewer: codebuddy/hy3, independent of the implementer. Read-only review; only the two report files were written.
- Brief: `/srv/orca/briefs/agent2mind/codex-t2-review-policy-fix.md` (the named `tasks/agent-codex-t2-review-policy-fix.md` is not present in this worktree; `tasks/agent-codex-t2-review-policy.md` in-tree is the round-1 brief). Also checked AGENTS.md "Current direction" rule 10 and `.agents/skills/karpathy-guidelines/SKILL.md`.

## What the change does

- `src/plan.mjs`: extracts `requiresReview(task, policy)` (`src/plan.mjs:532-536`) as the single gate used by both `reviewError` (`:538-545`) and `markDispatched` (`:971`); `markDispatched` now clears `task.reviewer` unconditionally per new attempt and adds the `review:<id>` gate task whenever the gate requires review, not only for `impact: 'high'`.
- `src/cli.mjs`: factors the three `loadRoles()` reads into `readReviewerPolicy()` (`:464`) and passes the configured policy to `validate`, `dispatch` and `accept-task`.
- `src/assessment.mjs`: reads roles and passes the configured policy as the only new argument to `markDispatched` (`:890-895`).
- `test/reviewer-gate.test.mjs`: adds re-dispatch tests for routine tasks under `mandatory`/`automatic`, an expanded policy matrix that asserts the dispatch-time gate task, and a corrupt-roles CLI case.
- `README.md`, `GUIDE.md`: `mandatory` now means an accepted independent review for every implementation task, with a clean verdict allowing acceptance; human approval is scoped to `humanApprovalRequired` plans and merging/pushing `main`.

## Lead-note checks

1. **Duplicate dispatch does not wipe a post-dispatch review.** `markDispatched` checks task state at `src/plan.mjs:954-956` and returns `{ ok: true, duplicate: true, changed: false }` **before** the reviewer clear at `:970`. Empirical probe: dispatch T1 with `attemptId: A1` under `mandatory`, record an accept review, re-call `markDispatched` with the same `attemptId: A1` → `duplicate: true`, `changed: false`, `reviewer.agent: 'goose'`, `attempt: 1`, `state: 'dispatched'`. A review recorded after the first dispatch survives a same-attempt duplicate; only a genuine retry (new attempt) clears it. Round-1 S1 is fixed without introducing a duplicate-path regression.
2. **One rule, used in both places.** `requiresReview` (`src/plan.mjs:532-536`) is called only from `reviewError:539` and `markDispatched:971`; a repo-wide grep found no other review-requirement expression in `src/`. Its core expression `mandatory || (automatic && (high || security))` matches the `gated` expression in `src/assessment.mjs:1177-1178`, and the reviewer-gate/`taskType: 'review'` exclusion matches the `taskType === 'review'` skip at `:1176`. `advisory` remains non-blocking in `plan.mjs` while still dispatching a review job in assessment — pre-existing, intentional distinction, not a divergence introduced here (see N1 for the `disabled`/high edge).
3. **`assessment.mjs` scope.** `git diff e1d1332 359306b -- src/assessment.mjs` is only `const roles = deps.readRoles();` plus the `reviewerPolicy:` argument in the `markDispatched` call. The cumulative diff against `09b418c` shows no other `assessment.mjs` change. `review-*.mjs`, `role-config.mjs`, `data/`, `package.json` are untouched.
4. **Docs wording.** `grep -n "requires human approval" README.md GUIDE.md` returns no matches (exit 1). Both files now describe `mandatory` as "every implementation task needs an accepted independent review", a clean verdict allowing orchestrator acceptance (operator decision 2026-11-29), and human approval only for `humanApprovalRequired` plans and `main` merges/pushes. The latter is consistent with `src/plan.mjs:757-758,778,807`, where `humanApprovalRequired` is still enforced at authorization/finalization.
5. **Corrupt roles.json test.** `test/reviewer-gate.test.mjs:161-166` writes `'{'` to `AGENT2MIND_ROLES`, dispatches a routine security task, runs `workplan validate` and asserts status 4 with a `review-required` blocking finding — the same result as the missing-roles case at `:157`. `loadRoles` catches `JSON.parse` failures (`src/role-config.mjs:69`), `roleConfig` falls back to `automatic` (`:99`), and `effectiveReviewPolicy` therefore requires review for a security task. The CLI test performs 8 subprocess spawns, one more than the round-1 version, within the brief's "one extra spawn at most" cap (~28 s).

## Findings

### Blocking

None.

### Notes

- **N1 — pre-existing `disabled` + high-impact mismatch between plan and assessment review gating.** `src/assessment.mjs:1176` skips all review jobs when `reviewerPolicy === 'disabled'`, while `src/plan.mjs:528,535` still bumps a high-impact task to `automatic` and requires review. **Scenario:** with `reviewerPolicy: 'disabled'` in roles.json, a high-impact task is dispatched with a `review:T1` gate task, but assessment never dispatches a reviewer; `workplan accept-task` repeatedly fails with `review-required`. This behavior is present unchanged at round-1 base `09b418c` (`reviewError` used the same `effectiveReviewPolicy` bump; assessment skipped `disabled`), and the brief explicitly excludes other `assessment.mjs` changes, so it is not attributed to this branch. The policies that gate acceptance (`mandatory`, `automatic`) now match assessment exactly.

## Checks performed

| Check | Command | Result |
| --- | --- | --- |
| Scope, round 2 | `git diff --stat e1d1332 359306b` | 6 files, +64/−21; no implementation file touched by this review |
| Scope, cumulative | `git diff --stat 09b418c HEAD` | 6 files, +145/−40; round-1 S1/N1 and codebuddy N1 all addressed |
| Syntax | `node --check src/plan.mjs && node --check src/cli.mjs && node --check src/assessment.mjs` | pass |
| Focused tests | `node --test test/reviewer-gate.test.mjs test/plan.test.mjs` | **36 tests, 36 pass, 0 fail** (~28.6 s) |
| Full suite | `npm test` | **1377 tests, 1377 pass, 0 fail** (~45 s) |
| Docs check | `grep -n "requires human approval" README.md GUIDE.md` | no matches (exit 1) |
| Duplicate path | inline `node --input-type=module` dispatch → review → same-attempt re-dispatch | `duplicate: true`, reviewer preserved, attempt unchanged |
| Review-rule call sites | grep for `requiresReview|reviewError|markDispatched` in `src/` | single helper, two call sites, all dispatchers pass the policy |
| Brief verification | `test -s` + `JSON.parse` of both report files | pass |

## Areas not verified

- No live dispatcher run: assessment's review-job dispatch loop was reviewed statically and via policy-matrix unit tests, not exercised against a real running scheduler, JEV/MS decision path or live `data/roles.json`.
- Corrupt-roles behavior was verified for `workplan validate` only (as the brief specifies); `workplan dispatch` and `task-review` with a corrupt roles file were not exercised.
- `advisory` and `disabled` policies were checked by unit tests and static inspection only; no end-to-end scenario with those policies configured in a real fleet was run.
- No server started; ports 7317/7417 untouched; no external network calls.
- No changes were made to implementation files; the branch's own commit remains the only source change.
